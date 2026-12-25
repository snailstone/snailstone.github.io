---
title: 给 RT-Thread 的 Bitmap 单元测试接入 CI：我的 20 行改动和一次审查
date: 2026-12-25 11:00:00
tags:
  - RT-Thread
  - GitHub Actions
  - 单元测试
categories:
  - RT-Thread
description: 拆解 PR #12244 的配置、QEMU 测试矩阵和日志检查，复盘为什么本地跑通了五个测试单元，维护者仍要求修改。
---

我给 RT-Thread 提交的第二个 PR 只改了两个文件，加了 20 行。收到审查邮件时，我手里有一份写着 `PASSED` 的日志，维护者却指出，按我提交的这个版本，两个新增的 CI 任务都会失败。

我们各自看的究竟是哪一份代码？要回答这个问题，得从我为什么要给一组已经写好的测试再提一个 PR 说起。

<!-- more -->

## 1. 写好了测试，为什么还要有人给它接 CI？

RT-Thread 里有个函数叫 `rt_bitmap_next_clear_bit()`，负责在指定范围内找第一个值为 0 的位。假设用 1 表示占用、0 表示空闲，从编号 0 开始查找，下面这组数据应该返回 5。

```text
编号    0 1 2 3 4 5 6 7
占用    1 1 1 1 1 0 1 0
                  ↑
              第一个空闲位
```

有人优化了这个函数。如果一个机器字里的位全是 1，就可以整字跳过。这个优化随 [#12225](https://github.com/RT-Thread/rt-thread/pull/12225) 合入。随后，GreyFoox 在 [#12241](https://github.com/RT-Thread/rt-thread/pull/12241/files) 里补了五个测试单元，覆盖整字跳过、起点或终点落在字中间、没有空闲位，以及起点大于等于终点的情况。

我在实习日报里看到的任务，来自测试代码中的一个默认值。打开 #12241 的 `components/utilities/libadt/utest/Kconfig`，能看到这几行。

```kconfig
config RT_UTEST_LIBADT_BITMAP
    bool "Bitmap Test"
    depends on RT_USING_ADT_BITMAP
    default n
```

`default n` 表示这组测试默认关闭。即使把测试源码合进仓库，只要没有构建配置选中它，后续修改算法时，自动检查依然可能把它漏掉。

持续集成（CI）通过频繁构建和测试代码变更，让开发者尽早发现问题。放到这个任务里，我希望以后有人修改 Bitmap 算法时，能从 CI 日志里直接看到这组测试的结果。

## 2. 拆开我的 PR，20 行代码分别做了什么？

下面的行号以 [#12244 的提交 7ffbe9f](https://github.com/RT-Thread/rt-thread/pull/12244/files) 为准。可以对照改动看，7 行配置、4 行矩阵、9 行结果检查，包含空行。

### 第一步：让构建系统选中测试

我先打开同目录下的 `i2c.cfg`，发现里面有两行名字很像的配置。一个开 I2C 功能，另一个开 I2C 测试。顺着这个思路，我查了 Bitmap 的依赖，写出了 `.github/utest/configs/components/libadt.cfg`。

```ini
# dependencies
CONFIG_RT_CONSOLEBUF_SIZE=1024
CONFIG_RT_USING_CI_ACTION=y

CONFIG_RT_USING_ADT=y
CONFIG_RT_USING_ADT_BITMAP=y
CONFIG_RT_UTEST_LIBADT_BITMAP=y
```

前两项沿用 I2C 的配置。控制台输出缓冲区设为 1024，`RT_USING_CI_ACTION` 会选中 utest 框架和自动运行功能，可以在 `src/Kconfig:252` 看到这条关系。

最后三项依次开启 ADT 库、Bitmap 功能和 Bitmap 测试。这里的 `CONFIG_` 是写入配置文件时使用的前缀。在 #12241 的 `SConscript` 里，真正决定是否加入测试源文件的是这两行。

```python
if GetDepend(['RT_UTEST_LIBADT_BITMAP']):
    src += ['test_bitmap.c']
```

顺着这个条件往回查，就知道为什么要确认开关的最终值。写进 cfg 是第一步，生成的 `rtconfig.h` 里有对应宏、构建日志里出现 `test_bitmap.o`，才有证据说明这份源码参与了编译。

### 第二步：让 GitHub Actions 读到这份配置

刚开始我以为，把文件放进 `configs/components/` 就行了。后来顺着工作流里的变量找了一遍，发现它每次只读取当前任务指定的配置文件。

在 `.github/workflows/utest_auto_run.yml` 第 99 行的 `matrix.include` 下，我紧接着 I2C 那一项，在第 175～178 行加了两组任务。下面保留了原始配置，方便对照。

```yaml
- platform: { UTEST: "A9",            RTT_BSP: "bsp/qemu-vexpress-a9",      QEMU_ARCH: "arm",     QEMU_MACHINE: "vexpress-a9", SD_FILE: "sd.bin", KERNEL: "standard", "SMP_RUN":"" }
  config_file: "components/libadt.cfg"
- platform: { UTEST: "A9-rtsmart",    RTT_BSP: "bsp/qemu-vexpress-a9",      QEMU_ARCH: "arm",     QEMU_MACHINE: "vexpress-a9", SD_FILE: "sd.bin", KERNEL: "rtsmart",  "SMP_RUN":"" }
  config_file: "components/libadt.cfg"
```

两组任务都用 QEMU 模拟同一块 ARM 开发板，也都读取 `components/libadt.cfg`。区别在 `KERNEL`。Standard 使用 `arm-none-eabi-gcc`，RT-Smart 使用 `arm-linux-musleabi-gcc`，还会追加 Smart 的配置。这样可以分别检查同一组测试在两种构建环境中的表现。

最值得跟读的是这条路径。第 204 行把 `matrix.config_file` 赋给 `TEST_CONFIG_FILE`，第 206 行把 `UTEST_CONFIG_ROOT` 设为 `.github/utest/configs`。到第 384～385 行，脚本把两者拼起来。

```bash
echo CONFIG_RT_USING_UTESTCASES=y >> $TEST_BSP_ROOT/.config
cat $UTEST_CONFIG_ROOT/$TEST_CONFIG_FILE >> $TEST_BSP_ROOT/.config
```

第一行统一开启测试用例总开关，所以我没有在 `libadt.cfg` 里重复写它。第二行展开后，相当于执行下面这条命令。

```bash
cat .github/utest/configs/components/libadt.cfg >> bsp/qemu-vexpress-a9/.config
```

这里的 `>>` 表示追加。接着，第 399 行的 `scons --pyconfig-silent` 解析配置，第 404 行调用 SCons 编译，之后由 QEMU 启动固件。源码能不能进固件，取决于前面那几个开关能否在这份代码里生效。

### 第三步：确认跑到的就是 Bitmap

假设原来有 100 个测试，今天加了第 101 个。前 100 个都通过，漏掉的第 101 个连失败记录都不会留下。怎么让 CI 发现少跑了一项？

我参考了同一工作流里 DAC 和 I2C 的检查，在第 626 行加了一个步骤。

```yaml
- name: Verify libadt bitmap test execution
  if: ${{ env.TOOLCHAIN_INSTALLED != '' && matrix.config_file == 'components/libadt.cfg' }}
  run: |
    testcase=components.utilities.libadt.bitmap
    if ! grep -Fq "[  PASSED  ] [ result   ] testcase ($testcase)" qemu_output_${TEST_QEMU_ARCH}.log; then
      echo "Error: $testcase did not report a passing result."
      exit 1
    fi
```

第一层 `if` 限定了这一步的适用范围。工具链已安装、当前任务选择了 `libadt.cfg`，才去搜索日志。第二层 `if` 判断日志里有没有指定用例的通过记录。找不到就执行 `exit 1`，让这个步骤失败。

这里最容易填错的是用例名。源码文件叫 `test_bitmap.c`，但日志里要搜的名字来自 #12241 的注册语句。

```c
UTEST_TC_EXPORT(testcase, "components.utilities.libadt.bitmap", RT_NULL, RT_NULL, 20);
```

所以换成别的组件时，我会先找 `UTEST_TC_EXPORT` 的第二个参数，再写日志检查。按文件名猜，很容易让已经跑过的测试也被判成失败。

## 3. 本地通过，为什么审查仍要求修改？

提交前，我在一份临时源码副本里应用了 #12241 的补丁，适配了 Linux Simulator 的编译环境，再加载测试配置启动模拟器。下面是当时的输出节选。

```text
[I/utest] [==========] utest unit name: (test_start_ge_limit)
[I/utest] [==========] utest unit name: (test_full_word_skip)
[I/utest] [==========] utest unit name: (test_start_in_middle)
[I/utest] [==========] utest unit name: (test_limit_in_middle)
[I/utest] [==========] utest unit name: (test_no_clear_bit)
[I/utest] [  PASSED  ] [ result   ] testcase (components.utilities.libadt.bitmap)
[I/utest] [==========] [ utest    ] 1 tests from 1 testcase ran.
```

明明有五行，最后怎么只算一次？这五个函数由 `UTEST_UNIT_RUN` 在同一个 `testcase()` 中调用，再通过一次 `UTEST_TC_EXPORT` 注册。我的 CI 检查能确认这组用例报告了通过。要核对组内五个单元是否都执行了，还要看前面的五行。

我还用 Kconfiglib 分别解析了 A9 Standard 和 RT-Smart 两套配置，确认应用补丁后两边都能打开测试开关。实际跑出上面日志的是 Linux Simulator。两套 ARM QEMU 固件的运行结果仍需由对应任务验证。

收到 [#12244 的审查意见](https://github.com/RT-Thread/rt-thread/pull/12244) 后，我把两边的代码列在了一起。

| 当时的验证环境 | 有我的 CI 配置 | 有 #12241 的测试源码和开关定义 |
| --- | --- | --- |
| 本地临时副本 | 有 | 有 |
| 我的 PR 与当时的上游合并后的版本 | 有 | 没有 |

审查时 #12241 还没合入上游。对于普通的 `pull_request` 工作流，GitHub 默认检出当前 PR 与目标分支的临时合并结果。即使我在 PR 正文写了 `Depends on #12241`，GitHub 也不会把另一个 PR 的代码一起取来。

这就解释了维护者为什么能预测两个新任务都会失败。Kconfig 找不到测试开关的定义，配置被忽略，固件里也没有 `test_bitmap.c`。最后运行到我加的 `grep`，日志里自然找不到通过记录。

维护者建议等 #12241 合入，再把我的分支更新到包含它的版本，重新跑 CI。这里我会保留结果检查。如果直接删掉它，最初想解决的漏测问题又回来了。

## 4. 用一个 C 函数复现漏测

为了弄清楚一个程序怎么能在没执行测试的情况下返回成功，我在自己的练习仓库里把问题缩小到一个 `max()` 函数。第 4 节的实验只需要 GCC 和 Bash。它和 RT-Thread 的漏测原因不同，但都能说明为什么还得检查测试执行记录。

单元测试针对一个可独立验证的行为。以函数 `max(a, b)` 为例，每个测试用例都需要给出输入和预期结果，再把函数的实际返回值与预期结果比较。

| 输入 | 预期结果 | 覆盖的情况 |
| --- | ---: | --- |
| `8, 2` | 8 | 第一个数较大 |
| `3, 5` | 5 | 第二个数较大 |
| `4, 4` | 4 | 两数相等 |
| `-5, -3` | -3 | 两个负数 |
| `0, -1` | 0 | 包含零 |

如果函数错误地总是返回第一个参数，第一组和第三组仍会通过。第二组可以直接暴露这个错误。选择用例时，要考虑哪些输入能够区分正确实现和可能出现的错误实现。

C 标准库提供了 `assert` 宏。下面的程序可以保存为 `t1.c`。

```c
#include <assert.h>
#include <stdio.h>

int max(int a, int b)
{
    return a > b ? a : b;
}

int main(void)
{
    assert(max(8, 2) == 8);
    assert(max(3, 5) == 5);
    assert(max(4, 4) == 4);
    puts("All tests passed!");
    return 0;
}
```

断言启用时，条件为假会触发 `abort()`，后面的断言随之跳过。若在包含 `<assert.h>` 时已定义 `NDEBUG`，标准 `assert` 连参数表达式都不会求值。上例中的三次 `max()` 调用会全部消失，最后的 `puts()` 依然会执行。

把函数体改成 `return a;`，保留原来的三条断言，用同一份有错误的程序运行两次。

```bash
gcc t1.c -o t1 && ./t1
gcc -DNDEBUG t1.c -o t1-release && ./t1-release
```

第一次会在 `max(3, 5)` 处中止，第二次却会输出 `All tests passed!`。那句成功提示是程序自己打印的，能走到那里，根本不需要执行一次检查。

**需要在所有构建配置下执行的测试，应显式调用被测函数、比较结果，并在失败时返回非零状态。** 后文给出完整示例。

### 从退出状态判断构建结果

在 Bash 中，`$?` 保存上一条命令的退出状态。要查看测试程序的状态，应在程序结束后立即读取。

```bash
gcc -Wall -Wextra t1.c -o t1 && ./t1
echo $?
```

`&&` 让编译成功成为运行程序的前提。即使目录里还留有上次生成的可执行文件，本次编译失败后也不会误跑旧程序。

| Bash 中观察到的状态 | 常见含义 |
| --- | --- |
| 0 | 命令成功 |
| 1 | 程序主动报告失败，例如测试结果与预期不符 |
| 127 | 找不到命令 |
| 134 | 在常见 Linux 环境中，进程因信号 6（SIGABRT）终止，Bash 报告 128 + 6 |

测试程序和外层脚本各有自己的退出状态。例如测试程序因断言失败返回 134，脚本捕获后执行 `exit 1`，GitHub Actions 看到的步骤退出状态就是 1。

## 5. 对照练习仓库理解 GitHub Actions

工作流文件放在仓库的 `.github/workflows/` 目录中。

| 概念 | 作用 | 示例 |
| --- | --- | --- |
| Workflow | 定义完整的自动化流程 | `ci.yml` |
| Event | 触发工作流的事件 | `push`、`pull_request` |
| Job | 由一组步骤组成的任务 | 编译并测试 |
| Runner | 执行任务的机器 | `ubuntu-latest` |
| Step | 任务中的一个操作 | 检出源码、运行脚本 |

同一 Job 中的步骤按顺序执行，共享工作目录。不同 Job 默认可以并行运行。使用 GitHub 托管的 Runner 时，每个 Job 通常获得独立环境。

### push 和 pull_request 分别测哪个版本？

| 事件 | 常见触发时机 | 默认检出的版本 |
| --- | --- | --- |
| `push` | 向某个仓库推送分支更新 | 本次推送后的提交 |
| `pull_request` | 创建、重新打开 PR，或更新 PR 源分支 | 对可合并的开放 PR，通常是 GitHub 生成的临时合并提交 |

向 Fork 中已有 PR 的分支推送一次，可能触发两次检查。Fork 收到 `push`，上游收到 `pull_request` 的 `synchronize` 事件。实际运行取决于两边各自的工作流、过滤条件和审批设置。

`actions/checkout` 默认检出触发事件指定的版本。假设目标分支最新提交为 D，开发分支最新提交为 F，GitHub 为此次 PR 生成临时合并提交 M。

```text
A ── B ── C ── D
      ╲         ╲
       E ── F ── M
```

PR 检查可以提前验证 D 和 F 合在一起的效果。另一个尚未合入目标分支的独立 PR 不会自动包含在 M 中。

在检出源码后添加以下步骤，可以核对实际测试的版本。

```yaml
- name: Show revision
  run: |
    echo "Event: $GITHUB_EVENT_NAME"
    echo "Ref: $GITHUB_REF"
    echo "Event SHA: $GITHUB_SHA"
    git rev-parse HEAD
    git log -1 --oneline
```

看到 `refs/pull/1/merge` 时，表示引用的是 PR #1 的临时合并结果。`git rev-parse HEAD` 显示当前工作目录实际检出的提交号。

## 6. 用矩阵覆盖多种编译环境

我在练习仓库给测试加上计数后，[第 5 次运行](https://github.com/snailstone/ci-learning/actions/runs/51709131537) 的两个 Release 任务都暴露了漏测。改成显式比较后，[第 7 次运行](https://github.com/snailstone/ci-learning/actions/runs/51709220250) 的四个任务全部通过。下面三个文件组成一个可运行的例子。目录结构如下。

```text
.github/workflows/ci.yml
ci.sh
t1.c
```

### 工作流：.github/workflows/ci.yml

```yaml
name: C build matrix

on:
  push:
  pull_request:

permissions:
  contents: read

jobs:
  test:
    runs-on: ubuntu-latest
    strategy:
      fail-fast: false
      matrix:
        compiler: [gcc, clang]
        profile: [debug, release]
    steps:
      - uses: actions/checkout@v6
      - name: Build and test
        env:
          CC: ${{ matrix.compiler }}
          PROFILE: ${{ matrix.profile }}
        run: bash ci.sh
```

`matrix` 将两个编译器和两种配置组合成四个独立 Job。`fail-fast: false` 允许其他组合在某个 Job 失败后继续运行，便于对比结果。

### 构建脚本：ci.sh

```bash
#!/usr/bin/env bash
set -euo pipefail

cc=${CC:-gcc}
case "${PROFILE:-debug}" in
    debug)   flags=(-O0 -g) ;;
    release) flags=(-O2 -DNDEBUG) ;;
    *) echo "Unknown profile: $PROFILE" >&2; exit 2 ;;
esac

"$cc" -std=c11 -Wall -Wextra -Werror "${flags[@]}" t1.c -o t1

log=$(mktemp)
trap 'rm -f "$log"' EXIT
./t1 | tee "$log"
if ! grep -Fxq '[PASS] max: 5 checks' "$log"; then
    echo 'Missing result: expected 5 completed max checks' >&2
    exit 1
fi
```

- `-O0 -g` 关闭大部分优化并生成调试信息。
- `-O2 -DNDEBUG` 启用优化并定义 `NDEBUG`。两者是独立选项，单独使用 `-O2` 不会关闭标准断言。
- `tee` 同时显示并保存输出。`pipefail` 让测试程序的失败能够传递到整条管道，即使 `tee` 成功也能被发现。
- `grep -Fxq` 检查是否存在完整的预期结果行。这里约定执行五项检查，增减用例时要同步更新这个数量。

### 数据驱动测试：t1.c

用下面的完整程序替换第 4 节的示例。每组输入和预期值存放在同一行，所有用例共用一段比较逻辑。

```c
#include <stdio.h>

int max(int a, int b)
{
    return a > b ? a : b;
}

int main(void)
{
    const struct
    {
        int a, b, expected;
    } cases[] = {
        {8, 2, 8},
        {3, 5, 5},
        {4, 4, 4},
        {-5, -3, -3},
        {0, -1, 0},
    };

    size_t checks = 0;
    for (size_t i = 0; i < sizeof(cases) / sizeof(cases[0]); ++i)
    {
        int actual = max(cases[i].a, cases[i].b);
        if (actual != cases[i].expected)
        {
            fprintf(stderr, "[FAIL] max(%d, %d): expected %d, got %d\n",
                    cases[i].a, cases[i].b, cases[i].expected, actual);
            return 1;
        }
        ++checks;
    }

    printf("[PASS] max: %zu checks\n", checks);
    return 0;
}
```

本地复现某个 Job 时，只要传入对应的环境变量。例如 `CC=clang PROFILE=release bash ci.sh`。正确版本输出 `[PASS] max: 5 checks`。将函数改为总是返回第一个参数后，第二组输入会暴露错误。

```text
[FAIL] max(3, 5): expected 5, got 3
```

## 7. CI 故障排查速查表

| 现象 | 优先检查 |
| --- | --- |
| 推送后没有运行记录 | 事件类型、分支与路径过滤、Actions 审批状态 |
| PR 的提交号与本地不同 | `GITHUB_REF`、`GITHUB_SHA` 和实际检出的 HEAD |
| Debug 通过，Release 执行了零项检查 | `NDEBUG`、条件编译、函数调用是否放在断言里 |
| 编译通过，日志里缺少指定用例 | 测试源码是否存在、配置依赖、构建脚本和注册名称 |
| 测试打印失败，工作流仍然通过 | 程序退出状态、管道的 `pipefail`、工作流的 `continue-on-error` |
