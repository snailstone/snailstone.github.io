---
title: 从一行断言到 GitHub Actions，我是怎么查清 RT-Thread 外设测试覆盖情况的
date: 2026-12-25 23:30:00
tags:
  - RT-Thread
  - GitHub Actions
  - 单元测试
  - Kconfig
categories:
  - RT-Thread
description: 跟着一个 I2C 测试读懂 utest 注册、Kconfig、SConscript 和 QEMU 测试矩阵，再用同一套方法核查 10 类外设。
---

我已经给 RT-Thread 提交过一份 CI 配置了，结果第二次看测试矩阵，还是把 I2C 的配置和下一行的开发板抄到了一起。偏偏两行写的都是 A9，答案居然还对了。

[上一篇](/2026/12/25/rt-thread-ci-first-lesson/)记录了我给 Bitmap 测试接入 CI 的经历。这次的实习作业看起来更简单，导师让我对照 [Issue #11446](https://github.com/RT-Thread/rt-thread/issues/11446)，查清 10 类外设中哪些有单元测试，哪些已经接入 CI。

我在终端敲下第一条命令，屏幕上刷出几十个文件。盯着其中的 `i2c_tc.c`，我发现自己只能回答「测试写在哪儿」。**从一个 C 文件到 GitHub 上的绿勾，中间究竟发生了什么？**

<!-- more -->

本文按 [RT-Thread 的 2b9d73da3c 版本](https://github.com/RT-Thread/rt-thread/tree/2b9d73da3cd85b2ba1cd50e116bfd4a8c5542595) 核查。跟读时可以在 VS Code 里按 `Ctrl + P`，粘贴文中的 `路径:行号`。前半程只需要读代码。

## 1. 先看一个测试究竟在测什么

在仓库根目录执行下面的命令，就能找出驱动目录中包含测试注册宏的文件。

```bash
git grep -l UTEST_TC_EXPORT -- components/drivers
```

我挑了 I2C。假设开发板上接了一颗温度传感器，应用想读取温度，可以通过 I2C 总线与它通信。驱动负责把软件发出的请求落实到设备操作上。这里先把问题缩小一点，**如果上层交给 I2C 框架两条消息，底层收到的还是那两条吗？**

打开 `components/drivers/i2c/utest/i2c_tc.c:157`。

```c
uassert_int_equal(rt_i2c_transfer(bus, msgs, 2), 2);
uassert_int_equal(i2c_tc_ctx.xfer_count, 1);
uassert_int_equal(i2c_tc_ctx.last_num, 2);
```

第一次看到这三个数字，我还以为中间那个 `1` 写错了。把它们翻译成三个问题，就清楚了。

| 断言 | 期望 |
| --- | --- |
| 传输函数返回了多少？ | 成功处理 2 条消息 |
| 模拟总线的传输函数被调用了几次？ | 1 次 |
| 这一次调用收到了几条消息？ | 2 条 |

一次调用可以传一组消息。假如有人把实现改成分两次传，每次传一条，即使最后返回值还是 2，第二条断言也能发现变化。

继续往下读，测试还会逐项核对地址、读写标志、长度和缓冲区指针。模拟总线会记下收到的参数，所以没有接传感器也能做这些检查。至于真实板子上的接线和电气时序，这些断言就回答不了了。

## 2. 六个测试，为什么 CI 只搜一个名字？

往下跳到同一个文件的第 348～359 行。

```c
static void testcase(void)
{
    UTEST_UNIT_RUN(i2c_tc_register_test);
    UTEST_UNIT_RUN(i2c_tc_transfer_test);
    UTEST_UNIT_RUN(i2c_tc_addr_10bit_test);
    UTEST_UNIT_RUN(i2c_tc_error_test);
    UTEST_UNIT_RUN(i2c_tc_empty_transfer_test);
    UTEST_UNIT_RUN(i2c_tc_missing_ops_test);
}

UTEST_TC_EXPORT(testcase, "components.drivers.i2c.framework",
                utest_tc_init, utest_tc_cleanup, 10);
```

刚才读的传输测试排在第二。这里有三个层次。

- **断言**检查一个具体预期，例如调用次数等于 1。
- **测试单元**把相关断言组织到一个函数里，例如 `i2c_tc_transfer_test`。
- **测试用例**通过 `testcase()` 依次调用这六个单元，对外注册一个名字 `components.drivers.i2c.framework`。

我曾以为 utest 框架里装着仓库中的全部测试。后来读到 `components/utilities/utest/utest.c:332`，看到框架通过 `tc_table[i].tc()` 调用用例入口，才理解了「注册」的含义。可以把它想成一张写着名字和函数入口的表。框架负责查表、调用函数、记录结果。

可这张表在运行中的固件里。仓库里放着一份 C 文件，怎么确定构建时选中了它？

## 3. 顺着构建脚本，找到三个开关

打开 `components/drivers/i2c/utest/SConscript:8`。

```python
if GetDepend(['RT_UTEST_I2C']):
    src += ['i2c_tc.c']

group = DefineGroup('utestcases', src,
                    depend=['RT_USING_UTESTCASES', 'RT_USING_I2C'],
                    CPPPATH=CPPPATH)
```

读这段 Python 时，先盯住 `src`。它一开始是空列表。第一个条件成立，脚本才把文件名放进去。接着 `DefineGroup` 把源码和头文件搜索路径等信息交给构建系统。这里的 `depend` 检查整组代码参与构建需要满足的配置条件。

| 开关 | 它回答的问题 |
| --- | --- |
| `RT_USING_I2C` | 固件需要 I2C 功能吗？ |
| `RT_USING_UTESTCASES` | 本次构建允许加入测试用例吗？ |
| `RT_UTEST_I2C` | 具体选中 I2C 这组测试了吗？ |

想想那块读温度的开发板。平时只想采集温度，完全可以开 I2C 功能，关掉测试用例。打开 `bsp/qemu-vexpress-a9/.config`，第 295 和 481 行就是个现成的例子。

```text
CONFIG_RT_USING_I2C=y
# CONFIG_RT_USING_UTESTCASES is not set
```

这又引出了我当时最大的疑问。既然开发板的测试总开关是关的，CI 怎么跑得起来？

## 4. 一份开发板配置，怎么变成测试配置？

### 4.1 到处都是 Kconfig，最终听谁的？

各个模块分别在 Kconfig 里声明自己的选项。开发板的 Kconfig 通过引用其他 Kconfig，把这些选项组织成一套配置菜单。比如 `components/drivers/i2c/Kconfig:343` 定义了刚才的测试开关。

```kconfig
config RT_UTEST_I2C
    bool "I2C framework Test"
    default n
    depends on RT_USING_UTESTCASES
```

它默认关闭，依赖测试用例总开关，还处在文件上方的 `if RT_USING_I2C` 范围内。默认值给出了初始选择，依赖条件决定这个选项什么时候能生效。

开发者可以在开发板工程目录运行 `scons --menuconfig`，勾选功能后保存。对照下面三处，就能看到同一个选项的不同写法。

| 文件 | I2C 功能开关长什么样 |
| --- | --- |
| `components/drivers/i2c/Kconfig:1` | `menuconfig RT_USING_I2C` |
| `bsp/qemu-vexpress-a9/.config:295` | `CONFIG_RT_USING_I2C=y` |
| `bsp/qemu-vexpress-a9/rtconfig.h:194` | `#define RT_USING_I2C` |

这份开发板的 `.config` 已经随仓库提交。CI 可以拿它当起点，不用每次都从空白菜单开始。

### 4.2 CI 怎么替人勾选？

打开 `.github/utest/configs/components/i2c.cfg:1`。这个文件只有几行。

```text
# dependencies
CONFIG_RT_CONSOLEBUF_SIZE=1024
CONFIG_RT_USING_CI_ACTION=y

CONFIG_RT_USING_I2C=y
CONFIG_RT_UTEST_I2C=y
```

奇怪，明明说需要三个开关，怎么少了 `RT_USING_UTESTCASES`？答案藏在 `.github/workflows/utest_auto_run.yml:380-395`。下面摘出其中四行。

```bash
echo CONFIG_RT_USING_UTESTCASES=y >> $TEST_BSP_ROOT/.config
cat $UTEST_CONFIG_ROOT/$TEST_CONFIG_FILE >> $TEST_BSP_ROOT/.config
echo >> $TEST_BSP_ROOT/.config
scons --pyconfig-silent -C $TEST_BSP_ROOT
```

`>>` 表示追加到文件末尾。第一行先打开公共的测试总开关，第二行再把这次选中的配置片段追加进去，第三行补换行。最后由配置工具根据 Kconfig 规则处理选项、更新头文件。

所以刚才看到的「关闭」是开发板原来的状态。CI 在自己的工作目录里改了这份配置。要判断测试开关是否生效，可以继续核对这次构建生成的 `rtconfig.h`。

## 5. 配置分开存，测试就会按顺序跑吗？

我一开始以为 GitHub 会遍历 `configs` 目录，从上到下执行每个文件。直到把工作流第 171～174 行缩短，只留下平台、内核和配置文件，才看懂每一项的边界。

```yaml
- platform: { UTEST: "A9", KERNEL: "standard" }
  config_file: "components/dac.cfg"
- platform: { UTEST: "A9", KERNEL: "standard" }
  config_file: "components/i2c.cfg"
```

每个 `- platform` 开始一个新的矩阵项。**读到 `config_file` 要往上看。** 我开头抄错的就是这里。

这两个矩阵项各自创建一个 Job。工作流第 199～202 行把当前项的开发板目录和配置文件传给前面那段 Shell 脚本。把两个任务并排放，就能看出每一份配置去了哪里。

| 阶段 | DAC 任务 | I2C 任务 |
| --- | --- | --- |
| 起点 | 自己工作目录中的 A9 配置 | 自己工作目录中的 A9 配置 |
| 追加配置 | 公共开关和 `dac.cfg` | 公共开关和 `i2c.cfg` |
| 编译 | 生成包含 DAC 测试的固件 | 生成包含 I2C 测试的固件 |
| 运行 | 启动自己的 QEMU | 启动自己的 QEMU |

两个 Job 在资源允许时可以并行。回到第 2 节，I2C 用例中的六个函数则按 C 代码写出的顺序调用。**这两种顺序由不同的程序控制。**

配置兼容时，也可以把多组测试编进一份固件，省下一些编译时间。反过来，我的 [Bitmap PR #12244](https://github.com/RT-Thread/rt-thread/pull/12244) 只加了一份 `libadt.cfg`，却配了两个任务，因为我要在 Standard 和 RT-Smart 两种系统环境里验证同一组测试。现在我终于能解释自己为什么写了两行矩阵配置。

## 6. 从虚拟开发板到一行通过记录

### 6.1 A9 究竟是什么？

这里的 A9 指 ARM Cortex-A9 处理器。QEMU 在 CI 机器上模拟一块 VExpress-A9 开发板。BSP 是板级支持包，提供 RT-Thread 在这块板上运行所需的适配代码和配置。可以先读 `bsp/qemu-vexpress-a9/README.md:9-17`。

把工作流第 501～507 行的变量换成 I2C 任务里的值，核心命令如下，省略了部分启动参数。

```bash
qemu-system-arm -M vexpress-a9 \
    -kernel bsp/qemu-vexpress-a9/rtthread.bin \
    > qemu_output_arm.log 2>&1
```

这里有两层模拟。QEMU 提供能运行 ARM 固件的虚拟开发板，I2C 测试代码自己提供能记录传输参数的模拟总线。第 1 节里那三行断言用到的是后者。

### 6.2 如果固件启动了，测试却没跑呢？

工作流第 613～620 行专门检查了这一点。I2C 任务满足执行条件时，会运行下面这段脚本。

```bash
testcase=components.drivers.i2c.framework
if ! grep -Fq "[  PASSED  ] [ result   ] testcase ($testcase)" qemu_output_${TEST_QEMU_ARCH}.log; then
    echo "Error: $testcase did not report a passing result."
    exit 1
fi
```

这里又遇到了第 2 节注册的那个名字。`grep -Fq` 按原样搜索字符串，找到就返回 0。前面的 `!` 把判断取反，因此找不到通过记录或读取日志出错时，脚本会执行 `exit 1`。

这段检查能抓住一个很隐蔽的问题。假如构建时漏掉了整个测试文件，固件仍可能正常启动，其他测试也可能全部通过。单独查这个名字，才能发现目标用例缺席了。

同样，看到这一步报错时，也要先看原始日志。用例断言失败、用例没有编入、QEMU 提前退出，都可能让脚本找不到这行字。

## 7. 换成 DAC，我差点把依赖看漏了

轮到我独立调查 DAC 时，`components/drivers/misc/utest/SConscript:8-14` 里只看到了 `RT_UTEST_DAC` 和 `RT_USING_UTESTCASES`。我当时很兴奋，觉得自己发现了一个特例，模拟设备居然连 DAC 驱动框架都不用开。

接着翻到 `components/drivers/misc/utest/Kconfig:6`，只有一行就推翻了我的猜想。

```kconfig
depends on RT_USING_DAC
```

再看 `.github/utest/configs/components/dac.cfg:5-6`，功能和测试两个开关果然都开着。以后读构建脚本，我会把同目录的 Kconfig 一起打开。

另一个容易误判的是 Timer。`kernel/kernel_basic.cfg` 里确实有 `CONFIG_RT_UTEST_TIMER=y`，但追到 `src/utest/SConscript:29` 和 `src/utest/timer_tc.c`，注册名是 `core.timer`。它覆盖的是内核定时器。这次清单关注硬件定时器驱动，所以我把两者分开统计。

## 8. 回到作业，10 类外设究竟覆盖了多少？

下表记录 2026 年 12 月 25 日这次核查的结果。范围仅限导师指定的 10 项。注册名统一省略 `components.drivers.` 前缀，CI 栏按本地版本的 `utest_auto_run.yml` 和相关配置统计。未合并的用例名取自对应 PR。

| 外设 | 用例状态 | 注册名后缀 | CI 矩阵 | 相关 PR |
| --- | --- | --- | --- | --- |
| ADC | 仅 PR | `adc.framework` | 未见 | [#11974](https://github.com/RT-Thread/rt-thread/pull/11974) |
| DAC | 已合入 | `dac.framework` | A9 Standard | [#11976](https://github.com/RT-Thread/rt-thread/pull/11976)、[#11990](https://github.com/RT-Thread/rt-thread/pull/11990) |
| I2C | 已合入 | `i2c.framework` | A9 Standard | [#11982](https://github.com/RT-Thread/rt-thread/pull/11982)、[#11990](https://github.com/RT-Thread/rt-thread/pull/11990) |
| CAN | 已合入 | `can.send_recv` | 未见 | [#11752](https://github.com/RT-Thread/rt-thread/pull/11752) |
| PWM | 已合入 | `pwm.configuration_matrix` | 未见 | [#11754](https://github.com/RT-Thread/rt-thread/pull/11754) |
| RTC | 已合入 | `rtc.time`、`rtc.alarm` | 未见 | [#11755](https://github.com/RT-Thread/rt-thread/pull/11755) |
| Watchdog | 已合入 | `watchdog.smoke` | 未见 | [#11883](https://github.com/RT-Thread/rt-thread/pull/11883) |
| 硬件 Timer | 未发现 | — | 未见 | — |
| Sensor | 未发现 | — | 未见 | — |
| Touch | 仅 PR | `touch.framework` | 未见 | [#12002](https://github.com/RT-Thread/rt-thread/pull/12002) |

10 类外设里，6 类已有测试合入，其中 2 类接入了这份工作流。另有 2 类只在 PR 里找到，剩下 2 类暂未找到对应测试。这些数字统计的是外设种类，不能用来推算代码行覆盖率。

这次我做到了静态核查。没有实际启动 QEMU 或上板，也没有据此认定某次 CI 已经通过。以后有人问我「这个外设有测试吗」，我会先确认他想知道哪一步。

1. **写了吗？** 找测试源码和注册名，确认它在哪个版本里。
2. **选中了吗？** 对照 Kconfig、SConscript 和配置片段，再查构建实际生成的头文件。
3. **安排运行了吗？** 看矩阵项和执行条件，确认对应的平台与内核。
4. **这次通过了吗？** 打开对应提交的 Job，查目标用例的通过记录。

最初那条 `git grep` 只能帮我回答第一个问题。现在再看见 `components.drivers.i2c.framework`，我知道可以从日志里这个名字一路找回 C 文件，甚至找到最开始让我困惑的三个数字，2、1、2。
