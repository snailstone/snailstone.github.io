---
title: RT-Thread 单元测试全链路解析：从 Kconfig、SCons 到 utest 与 GitHub Actions
date: 2026-12-26 14:00:00
tags:
  - RT-Thread
  - GitHub Actions
  - 单元测试
  - Kconfig
  - SCons
  - QEMU
categories:
  - RT-Thread
description: 跟踪一个 Bitmap 测试开关，读懂 Kconfig、.cfg、.config、rtconfig.h 和 SConscript 的分工，再从链接表追到 utest 的运行日志与 CI 判定。
---

`libadt.cfg` 里明明写了 `CONFIG_RT_UTEST_LIBADT_BITMAP=y`，为什么固件里仍然可能没有 Bitmap 测试？反过来，假如跳过配置生成，直接把宏写进 `rtconfig.h`，构建系统为什么又可能选中它？

我给 RT-Thread 提交 CI 配置后，能照着工作流跑完两个任务，却一直说不清这两个问题。后来把 `GetDepend()` 的实现和生成 `rtconfig.h` 的代码放在一起读，才发现自己把**定义选项、选择选项、使用选项**混在了一起。

本文沿着一个真实的 Bitmap 测试，追踪每个文件读入什么、做出什么判断、把结果交给谁。最后再从 CI 日志反向排查一次漏测。

<!-- more -->

## 1. 先看全图，找到两份 PR 的交点

[第一篇](/2026/12/25/rt-thread-ci-first-lesson/)记录了 Bitmap CI 的审查背景，[第二篇](/2026/12/25/rt-thread-utest-from-source-to-ci/)介绍了怎样从一个外设的源码查到对应的测试矩阵。这次把视角放在中间的实现上。即使不搭建本地环境，也可以跟着源码读完正文。

![从 GitHub Actions 选择矩阵任务，到合成配置、解析规则、选择源码、编译链接、运行用例和检查测试结果的完整流程](/img/utest-bitmap-flow.svg)

图中，工作流在开头选择本次构建的输入，在结尾检查运行结果。中间的配置、构建和测试分别由不同程序完成。这也解释了为什么同一组测试会涉及两份 PR。

| 改动 | 负责的部分 | 单独拥有它，还缺什么？ |
| --- | --- | --- |
| [#12241 · 测试源码](https://github.com/RT-Thread/rt-thread/pull/12241/files) | 定义配置项、接入构建脚本、实现并注册用例 | 可以手动启用，但当时的 CI 没有安排这组测试 |
| [#12244 · CI 配置](https://github.com/RT-Thread/rt-thread/pull/12244/files) | 请求启用测试，安排两个任务，检查指定用例是否通过 | 如果检出的代码缺少 #12241，开关没有定义，也没有测试源码可编译 |

下文基于 `54166eb983`（#12241）和 `7ffbe9feee`（#12244）组合后的源码。`BSP` 指板级支持包，本文对应 `bsp/qemu-vexpress-a9/`。行号均以这次实验的版本为准。

### 跟读时记住三个名字

| 名字 | 出现在哪里 | 用它回答什么问题 |
| --- | --- | --- |
| `RT_UTEST_LIBADT_BITMAP` | Kconfig、配置头文件、构建脚本 | 构建时是否选中了测试？ |
| `bitmap_tc.c` | SConscript、编译日志和链接产物 | 实现测试的代码去了哪里？ |
| `components.utilities.libadt.bitmap` | 注册宏、运行日志和 CI 校验脚本 | 实际跑过的用例是哪一个？ |

这三个名字不会自动互相推导。`SConscript` 把开关和文件关联起来，文件里的 `UTEST_TC_EXPORT` 再把入口函数与运行时名称关联起来。读一个陌生模块时，先找到这两处连接，后面就知道该搜什么。

## 2. GitHub Actions 选择了什么？

打开 [`.github/workflows/utest_auto_run.yml`](https://github.com/RT-Thread/rt-thread/blob/7ffbe9feeece57837f8d81fa4f77edffd93bee10/.github/workflows/utest_auto_run.yml)。先看 `on`，再看 `jobs.test.if`。以 PR 为例，第 28～48 行按目标分支和改动路径筛选事件，第 72 行又要求仓库所有者是 `RT-Thread`。因此把同一份工作流推到个人 fork，即使出现了工作流记录，也可能看到这个 Job 被跳过。

任务满足运行条件后，再搜索 `components/libadt.cfg`。它在文件里出现三次，承担两种不同的职责。

| 位置 | 工作流在做什么 |
| --- | --- |
| 第 175～178 行 | `matrix.include` 为 A9 Standard 和 A9 RT-Smart 各安排一个任务，两者共用 `components/libadt.cfg` |
| 第 201～206 行 | 把当前矩阵项的板级目录和配置文件名传给 Shell |
| 第 626～633 行 | 根据 `matrix.config_file` 判断当前任务是否需要检查 Bitmap 通过记录 |

所以看到一个 `.cfg` 文件时，先查工作流里有没有任务选中它。还要区分「安排任务」和「给已有任务加检查」。后者不会再启动一次构建。

以 RT-Smart 为例，矩阵参数经过转换后，脚本拿到下面三个路径。

```bash
TEST_BSP_ROOT=bsp/qemu-vexpress-a9
UTEST_CONFIG_ROOT=.github/utest/configs
TEST_CONFIG_FILE=components/libadt.cfg
```

接下来，工作流第 375～399 行把多份输入汇入这块板的 `.config`。

| 写入顺序 | 来源 | 本例中提供的选择 |
| --- | --- | --- |
| 1 | BSP 自带的 `.config` | 已启用 Bitmap 功能，测试用例总开关默认关闭 |
| 2 | `.github/utest/configs/rtsmart/rtsmart.cfg` | 只在 Smart 任务中追加，开启 Smart、Memheap 及相关测试等 |
| 3 | 工作流中的 `echo CONFIG_RT_USING_UTESTCASES=y` | 两个任务都打开测试用例总开关 |
| 4 | `.github/utest/configs/components/libadt.cfg` | 启用 CI 模式、ADT、Bitmap 功能和 Bitmap 测试 |

这里有个容易忽略的细节。工作流里实际执行的是 `cat "$UTEST_CONFIG_ROOT/$TEST_CONFIG_FILE" >> "$TEST_BSP_ROOT/.config"` 这样的拼接操作。负责解析配置的程序随后读取 BSP 的 `.config`，它并不会自己去遍历 GitHub 的配置目录。

我最初一直在 `libadt.cfg` 里找测试总开关，后来才看到它来自工作流里的一行 `echo`。**要知道一个任务请求了哪些配置，得看它如何组装整份 `.config`。** 到这里，我们还只能说「请求开启」。

## 3. Kconfig 怎样决定哪些选择能生效？

![Kconfig 规则与写入 .config 的选择汇合，Kconfiglib 解析后生成有效配置，mk_rtconfig 生成头文件，SCons 与 C 预处理器分别读取宏](/img/utest-bitmap-config.svg)

### 3.1 为什么仓库里有这么多 Kconfig？

不同模块把选项定义放在自己的目录里。配置工具从当前 BSP 的入口开始，按 `source` 和 `rsource` 指定的路径读取其他文件。`rsource` 的路径相对于包含这条语句的文件，移动模块时尤其要注意这一点。

这次沿着 `bsp/qemu-vexpress-a9/Kconfig:9` 进入仓库根目录的 `Kconfig`，会看到两条值得分别追踪的路径。

```text
Kconfig
├── components/Kconfig                          第 3 行引入
│   └── components/utilities/Kconfig
│       └── components/utilities/libadt/Kconfig
│           └── RT_USING_ADT_BITMAP             功能开关
└── components/utilities/utest/Kconfig           第 4 行引入
    └── components/utilities/libadt/utest/Kconfig
        └── RT_UTEST_LIBADT_BITMAP              测试开关
```

这里画的是**文件引用关系**。如果删除 `components/utilities/utest/Kconfig:41` 的 `rsource`，且没有其他入口引入同一份定义，那么即使子目录中的 Kconfig 还在磁盘上，配置工具也读不到这条定义。把名字写进 `.cfg` 不能创建一个新选项。

### 3.2 找到了定义，为什么还可能选不中？

再看**选项依赖关系**。`components/utilities/libadt/utest/Kconfig:3-6` 只写了一个直接依赖。

```kconfig
config RT_UTEST_LIBADT_BITMAP
    bool "Bitmap Test"
    depends on RT_USING_ADT_BITMAP
    default n
```

读到这里还要回到引用它的上级文件。`components/utilities/utest/Kconfig:9-45` 的结构简化后如下。

```kconfig
if RT_USING_UTESTCASES
    rsource "../../../components/utilities/libadt/utest/Kconfig"
endif
```

外层 `if` 给里面的选项带来了额外依赖。即使配置工具已经读到了 Bitmap 测试定义，总开关关闭时，用户写下的 `y` 仍然无法生效。再往功能侧追，`components/utilities/libadt/Kconfig:11-14` 还要求 `RT_USING_ADT_BITMAP` 依赖 `RT_USING_ADT`。

这就是为什么只读离源码最近的那份 Kconfig 容易漏条件。下面三种情况都可能导致头文件里看不到测试宏，修复位置却各不相同。

| 缺少什么 | 会发生什么 | 应该改哪里 |
| --- | --- | --- |
| 选项定义或引用入口 | 当前配置系统不认识这个名字 | 补齐源码版本或 Kconfig 引用 |
| 依赖条件 | 认识这个名字，但当前条件下无法开启 | 检查外层 `if` 和直接、间接依赖 |
| 启用请求 | 定义和依赖都齐全，仍沿用 `default n` | 通过菜单、现有构建配置或 CI 片段选中它 |

独立的 `.cfg` 文件本身并非必需。开发者也可以用 `menuconfig` 选择同一项。CI 使用配置片段，是为了让同一组选择可以重复应用到不同的构建任务。

### 3.3 从 .config 到 rtconfig.h，谁在改写文件？

工作流执行 `scons --pyconfig-silent -C "$TEST_BSP_ROOT"`。跟进实现，可以找到一条完整的调用路径。

| 源码位置 | 实际动作 |
| --- | --- |
| `tools/options.py:129-130` | 把 `--pyconfig-silent` 映射到 `defconfig` 选项 |
| `tools/building.py:415-418` | 分派给 `env_utility.defconfig()`，处理完配置后退出本次调用 |
| `tools/env_utility.py:444-458` | 调用 Kconfiglib 的 `defconfig.main()` 处理 `.config`，再调用 `mk_rtconfig()` |
| `tools/env_utility.py:261-269` | 读取处理后的配置，以写入模式打开 `rtconfig.h` 并重新生成宏 |

注意 `.config` 在这里有两个时刻。解析前，它可以同时含有开发板原来的关闭值和 CI 追加的开启值。解析后，工具已经依据定义和依赖重新整理了它。在这次 Standard 实验中，同一项经历了以下变化。

```text
追加后    # CONFIG_RT_USING_UTESTCASES is not set
          CONFIG_RT_USING_UTESTCASES=y

解析后    CONFIG_RT_USING_UTESTCASES=y

头文件    #define RT_USING_UTESTCASES
```

我在 Smart 实验中漏写过一个 `echo`。`CONFIG_RT_USING_UTESTCASES=y >> "$BSP/.config"` 是合法的 Shell 赋值，却没有向标准输出写任何内容。结果是配置成功保存，总开关仍然关闭，先前追加的测试选择也没保留下来。排查时要在配置工具重写文件**之前**检查一次输入，再核对生成的头文件。

## 4. SCons 怎样决定哪个 C 文件参与编译？

第二次调用 `scons` 才进入正常构建。这里有三个名字很像、职责不同的文件。

| 文件 | 它提供什么 |
| --- | --- |
| `bsp/qemu-vexpress-a9/rtconfig.py` | Python 构建参数，包括编译器前缀、可执行目录、编译和链接选项 |
| `bsp/qemu-vexpress-a9/SConstruct` | 当前工程的构建入口，创建构建环境、收集各模块的目标文件、组织链接 |
| 各模块的 `SConscript` | 选择本模块的源文件、头文件目录和构建条件 |

另一个容易混淆的文件是刚才生成的 `rtconfig.h`。它和 `rtconfig.py` 同名不同后缀。前者记录生效的配置宏，后者告诉构建系统怎样调用工具链。

### 4.1 一个头文件，两个读者

我以前以为 `rtconfig.h` 只给 C 编译器用。看到 `tools/building.py:351-357` 才发现，Python 构建脚本也会先读一遍。

```python
PreProcessor = create_preprocessor_instance()
f = open('rtconfig.h', 'r')
contents = f.read()
f.close()
PreProcessor.process_contents(contents)
BuildOptions = PreProcessor.cpp_namespace
```

`BuildOptions` 保存解析出的宏。`GetDepend()` 在处理列表参数时逐项查这份表。下面是 `tools/building.py:522-528` 的核心逻辑，`building` 初始为 `True`。

```python
for item in depend:
    if item != '':
        if not item in BuildOptions or BuildOptions[item] == 0:
            building = False

return building
```

它不在磁盘上搜索 Kconfig，也不打开 `libadt.cfg`。这就能回答开头的思想实验。假如直接往头文件里加一个宏，跳过配置生成，这一轮构建确实可能读到它。但下次执行 `--pyconfig-silent`，头文件会按有效配置重建，手动修改也就丢了。

### 4.2 从父目录一直追到 #ifdef

`SConstruct:44` 调用 `PrepareBuilding()`。`tools/building.py:454-463` 依次进入 BSP、内核、CPU 移植代码和组件的构建脚本。走到 Bitmap，还要经过下面几道判断。

1. `components/utilities/libadt/SConscript:7-13` 检查 `RT_USING_ADT`。关闭时直接返回，子目录的脚本也就没有机会运行。
2. `components/utilities/libadt/utest/SConscript:7-12` 决定选哪个文件，以及整组代码是否参与构建。

```python
if GetDepend(['RT_UTEST_LIBADT_BITMAP']):
    src += ['bitmap_tc.c']

group = DefineGroup('utestcases', src,
                    depend = ['RT_USING_UTESTCASES', 'RT_USING_ADT_BITMAP'],
                    CPPPATH = CPPPATH)
```

这里 `depend` 列的是配置条件。`src` 列的是待编译文件。收集到文件名后，`DefineGroup` 仍然会检查整组条件。它和「某个 C 文件引用了哪些头文件，改动后需要重编哪些文件」是两个不同的问题。

等到编译器处理 `bitmap_tc.c:15-126`，同一个宏还有第二个读者。

```c
#ifdef RT_UTEST_LIBADT_BITMAP
/* 测试函数和 UTEST_TC_EXPORT 都在这里 */
#endif
```

**SCons 用宏选择文件，C 预处理器用宏选择文件内的代码。** 即使强行把文件名加入 `src`，内部条件仍然可以排除整段实现。这也是看到 `.o` 之后还值得看一眼链接结果的原因。

## 5. 链接器怎样把测试交给 utest？

假设构建已经选中 `bitmap_tc.c`。下一步要找的是它如何从一个 C 文件，变成运行时可以按名字找到的用例。

![链接器将 bitmap_tc.o 和 memheap_tc.o 各自的注册记录放入 UtestTcTab，utest 根据首尾地址读取两条记录并执行入口函数](/img/utest-bitmap-registration.svg)

### 5.1 注册宏生成了什么？

在 `components/utilities/libadt/utest/bitmap_tc.c:115-124`，`testcase()` 依次调用五个 `UTEST_UNIT_RUN`，文件末尾只导出一次。

```c
UTEST_TC_EXPORT(testcase, "components.utilities.libadt.bitmap",
                RT_NULL, RT_NULL, 20);
```

跟到 `components/utilities/utest/utest.h:152-161` 的 GCC 适用分支。把宏参数代入后，保留关键结构，可以读成下面这样。

```c
rt_used static const struct utest_tc_export _utest_testcase
    rt_section("UtestTcTab") =
{
    "components.utilities.libadt.bitmap",
    20,
    RT_NULL,
    testcase,
    RT_NULL
};
```

我最初一直在找一个运行时调用的「注册函数」。这段代码实际定义了一条常量记录，把**名字和函数指针**存放在一起，并指定放进 `UtestTcTab` 段。名字给日志和命令行使用，函数指针给框架调用。

### 5.2 分散的记录怎样排到一起？

在 A9 工程中，`SConstruct:46-48` 根据 `RT_USING_SMART` 决定是否把默认的 `link.lds` 换成 `link_smart.lds`。这正是只修改交叉编译器前缀无法完成内核切换的一个例子。

打开 `bsp/qemu-vexpress-a9/link_smart.lds:17-19`。

```ld
__rt_utest_tc_tab_start = .;
KEEP(*(UtestTcTab))
__rt_utest_tc_tab_end = .;
```

`.` 表示链接器当前位置。中间一行收集各个目标文件的 `UtestTcTab` 输入段，并要求链接器保留它们。前后两个符号标记这片区域的起止位置。

本次 Smart 构建的 `rtthread.map` 中，Bitmap 和 Memheap 的记录各占 `0x14` 字节。起止地址之差为 `0xc00d4144 - 0xc00d411c = 0x28`，正好容纳两条记录。具体地址随构建变化，排查时要看记录来源和边界。

```bash
grep -B1 -A3 -F '*(UtestTcTab)' bsp/qemu-vexpress-a9/rtthread.map
```

`tools/building.py:940` 调用 `Env.Program` 完成程序链接。`.elf` 是链接后的程序，`.map` 是这次链接的布局记录。随后 `rtconfig.py:77` 定义的后处理命令调用 `objcopy`，从 ELF 导出 QEMU 要加载的 `rtthread.bin`。

## 6. 从启动到 PASSED，究竟是谁在执行测试？

把问题分成三个动作就容易理解了。GitHub Actions 在 Runner 上启动 QEMU，QEMU 加载 ARM 固件，固件中的 RT-Thread 再启动 utest。工作流最终拿到的是串口输出。

### 6.1 有框架、有用例、自动执行，是三个条件

| 开关 | 源码依据 | 解决的问题 |
| --- | --- | --- |
| `RT_USING_UTEST` | `components/utilities/utest/SConscript:6` | 是否构建 utest 框架本身 |
| `RT_USING_UTESTCASES` 和具体用例开关 | `components/utilities/utest/Kconfig:3-11` 及各模块脚本 | 允许哪些测试进入固件 |
| `RT_UTEST_USING_AUTO_RUN` | `components/utilities/utest/utest.c:431-448` | 是否在初始化阶段自动启动测试 |

在本例中，`libadt.cfg` 打开 `RT_USING_CI_ACTION`。`src/Kconfig:252-256` 由此选中框架和自动运行功能。**它没有替我们选中 Bitmap。** 这就解释了为什么总开关遗漏时，仍可能看到框架初始化成功。

### 6.2 从函数指针到日志里的名字

在 GCC 构建中，`utest.c:120-148` 根据链接器提供的首尾地址读取注册记录，建立运行时的 `tc_table`。开启自动运行后，`INIT_APP_EXPORT(utest_auto_run)` 将启动函数接入应用初始化，随后由测试线程执行用例。

看 `utest.c:326-342` 中的三行关键代码。

```c
tc_table[i].tc();
if (local_utest.failed_num == 0)
{
    LOG_I("[  PASSED  ] [ result   ] testcase (%s)", tc_table[i].name);
}
```

`tc_table[i].tc()` 调用的就是注册时传入的 `testcase`。日志中的 `%s` 来自同一条记录的 `name`。到这里，C 文件里写下的注册名终于出现在了串口里。

所以五个测试单元可以只产生一条 testcase 通过记录。下面是组合两份 PR 后的本地验证结果，两个环境都跑了同一组五个 Bitmap 单元。

| 环境 | 链接进固件并报告通过的用例 | utest 汇总 |
| --- | --- | --- |
| A9 Standard | `components.utilities.libadt.bitmap` | 1/1 |
| A9 RT-Smart | `components.utilities.libadt.bitmap`、`core.memheap` | 2/2 |

多出的 Memheap 可以一路追溯到 `rtsmart.cfg` 的第一行。只看汇总的数字，很难知道多跑了什么；从注册名出发就能把它和最开始的配置对应起来。

## 7. 串口输出怎样决定 CI 的结果？

回到 `utest_auto_run.yml`。第 505～511 行把 QEMU 的输出保存到日志。第 555～588 行监控失败记录、断言和 `all loops finished`。最后，我在第 626～633 行加了一项检查。

```bash
testcase=components.utilities.libadt.bitmap
if ! grep -Fq "[  PASSED  ] [ result   ] testcase ($testcase)" qemu_output_${TEST_QEMU_ARCH}.log; then
    echo "Error: $testcase did not report a passing result."
    exit 1
fi
```

日志由 utest 打印，`grep -Fq` 只负责按字面搜索。找到目标时返回 0。没找到或日志读取出错时返回非零，`!` 让脚本进入失败分支，再通过 `exit 1` 把结果交给 Actions。

为什么需要两种检查？把这次 Smart 固件里的两个用例代入就很直观了。

| 假设发生的情况 | 整体运行检查 | 单独检查 Bitmap 通过记录 |
| --- | --- | --- |
| 两个用例都通过 | 通过 | 通过 |
| Bitmap 漏编，只有 Memheap 运行且通过 | 可能通过 | 失败 |
| Bitmap 通过，Memheap 失败 | 失败 | 单看这一行会通过 |

表中两列是分别判断的结果。实际工作流里，前一步失败后，后续步骤可能直接跳过。**整体检查防止已有用例失败被忽略，按名检查防止预期用例缺席。**

这也是我后来重新理解自己那 20 行改动的地方。把 Kconfig 默认值改成 `y`，会改变其他满足依赖的工程，却没有规定在哪些环境验证。把 Bitmap 塞进 `i2c.cfg` 虽然可能省一次构建，将来删除 I2C 任务时却会连带丢掉 Bitmap 覆盖。独立的 `libadt.cfg` 让两个内核共用同一组选择，日志检查又明确了每个任务必须交出的结果。

## 8. 换一个组件，怎样反向定位问题？

假设同事说「我已经在 `.cfg` 里打开测试了，为什么 CI 里找不到？」先确定是哪次提交、哪个矩阵任务，再沿着下面的表查。每一步都尽量使用同一次构建的产物。

| 手上的证据 | 下一处检查 | 优先考虑的原因 |
| --- | --- | --- |
| 工作流里有矩阵项，却没有对应 Job | `on`、分支和路径过滤、Job 的 `if` | 事件不匹配，或仓库条件不满足 |
| Job 执行了，追加前后看不到目标行 | `TEST_CONFIG_FILE`、配置片段和重定向 | 变量指错文件，追加命令没有输出 |
| 追加后有 `=y`，生成的头文件里没有宏 | 上级 Kconfig 的 `rsource`、外层 `if` 和直接依赖 | 选项未定义或依赖未满足 |
| 宏存在，本次构建没有对应的 `.o` | 父目录脚本、`GetDepend`、`DefineGroup` | 子脚本未执行或编译组条件不满足 |
| `.o` 存在，映射表没有对应注册记录 | `#ifdef`、`UTEST_TC_EXPORT`、链接脚本 | 注册代码被排除或记录未被保留 |
| 映射表有记录，日志没有用例启动信息 | 实际启动的固件、自动运行选项、用例筛选 | 启动了旧固件，或框架没有运行这个用例 |
| 用例开始执行，始终没有通过记录 | 首个失败断言、超时、异常和日志完整性 | 用例失败或执行中断 |
| 终端显示通过，CI 专项校验失败 | 工作流读取的日志路径、注册名和匹配格式 | 检查了另一份日志，或者名称不一致 |

对我最有用的习惯，是把一句「已经开了」换成一句可以核对的话。比如「工作流追加了这个选项，但生成的头文件里没有宏」。这样下一步就可以直接去查配置定义和依赖，暂时不用碰编译器、链接脚本和 QEMU。

---

## 附录：用两份构建验证这条链

下面保留最小复现步骤。实验使用 Linux x86_64、Bash、SCons 4.8.1、Kconfiglib 14.1.0 和 QEMU 10.2.1，需要 `qemu-img` 和 `mkfs.fat`。两套工具链分别取自 [Standard 发布页](https://github.com/RT-Thread/toolchains-ci/releases/tag/v1.3) 和 [Smart 发布页](https://github.com/RT-Thread/toolchains-ci/releases/tag/v1.7)，假设已解压到 `~/toolchains`。

在已包含两份改动的仓库根目录运行以下命令。两个目标目录应当尚未使用。Git 工作树使用已提交的 `HEAD`，这样两次实验共用源码版本，各自生成配置和固件。

```bash
git worktree add --detach ../bitmap-standard HEAD
git worktree add --detach ../bitmap-rtsmart HEAD
```

打开两个终端，都从原仓库根目录开始。终端 A 执行 Standard 设置，终端 B 执行 Smart 设置。

```bash
# 终端 A
cd ../bitmap-standard
KERNEL=standard
export RTT_EXEC_PATH="$HOME/toolchains/gcc-arm-none-eabi-10-2020-q4-major/bin"
export RTT_CC_PREFIX=arm-none-eabi-
```

```bash
# 终端 B
cd ../bitmap-rtsmart
KERNEL=rtsmart
export RTT_EXEC_PATH="$HOME/toolchains/arm-linux-musleabi_for_x86_64-pc-linux-gnu/bin"
export RTT_CC_PREFIX=arm-linux-musleabi-
```

接下来的步骤在两个终端分别执行。先生成配置，每个干净工作树追加一次。

```bash
BSP=bsp/qemu-vexpress-a9
CFG=.github/utest/configs
"$RTT_EXEC_PATH/${RTT_CC_PREFIX}gcc" --version

if [ "$KERNEL" = rtsmart ]; then
    cat "$CFG/rtsmart/rtsmart.cfg" >> "$BSP/.config"
    echo >> "$BSP/.config"
fi
echo CONFIG_RT_USING_UTESTCASES=y >> "$BSP/.config"
cat "$CFG/components/libadt.cfg" >> "$BSP/.config"
echo >> "$BSP/.config"
scons --pyconfig-silent -C "$BSP"
grep -E '^#define (RT_USING_UTESTCASES|RT_USING_ADT_BITMAP|RT_UTEST_LIBADT_BITMAP|RT_USING_SMART|RT_UTEST_MEMHEAP)$' "$BSP/rtconfig.h"
```

两边都应当看到总开关、Bitmap 功能和 Bitmap 测试。Smart 还应出现 `RT_USING_SMART` 和 `RT_UTEST_MEMHEAP`。确认后再编译，检查注册记录。

```bash
scons -C "$BSP" -j4
find "$BSP/build" -name bitmap_tc.o
grep -F 'UtestTcTab' "$BSP/rtthread.map"
```

确认编译成功并生成本次的 `rtthread.bin` 后再启动。配置命令本身不会生成固件。我在第二次实验中漏掉过编译，也曾用相同的文件名覆盖上一轮日志。下面用 `mktemp` 给每次运行单独分配日志。

```bash
if [ ! -e "$BSP/sd.bin" ]; then
    qemu-img create -f raw "$BSP/sd.bin" 64M &&
        mkfs.fat "$BSP/sd.bin"
fi

LOG=$(mktemp "$HOME/bitmap-${KERNEL}.XXXXXX.log")
echo "$LOG"
qemu-system-arm -nographic -M vexpress-a9 \
    -kernel "$BSP/rtthread.bin" \
    -drive "file=$BSP/sd.bin,if=sd,format=raw" \
    2>&1 | tee "$LOG"
```

等待 `all loops finished`，按 `Ctrl+A`，松开后单按 `x` 退出。在同一终端按注册名检查通过记录。

```bash
grep -Fq '[  PASSED  ] [ result   ] testcase (components.utilities.libadt.bitmap)' "$LOG"
echo "$?"
```

两次实验都应返回 `0`。这是组合两份改动后对目标用例的本地验证。官方工作流还包含事件条件、严格编译选项、超时和整体失败检查，完整的 CI 状态仍要以对应提交的 Actions 运行记录为准。
