# BallNet 和 TableNet 的 GPU 微调

在 GTX 1080 Ti 上从 `52b9def` 的双头 BallNet 和 TableNet 开始微调。保留原 ONNX 算子、输入尺寸、输出名称和浏览器判定阈值。导出时用 ONNX Runtime 和 PyTorch 比对输出。运行时仍在浏览器本地推理。

| 权重 | 字节 | 本次版本的 SHA-256 |
| --- | ---: | --- |
| [BallNet](../../dist/assets/ballnet.onnx) | 52,093 | `5eb9f9e096914b0eef61583186cb89bc82056c02a6f94d7df60701988d85f90c` |
| [TableNet](../../dist/assets/tablenet.onnx) | 124,949 | `e66abed9c7ef697f23252c5100ac0c628af182c1dc1ab951da48ea704d982be6` |

## 数据与选择过程

从[上轮 139 段比赛](../ball-tracking/highlights/README.md)的 87 段开发片中选取有效标注。32 段 `check` 用于选模型，20 段 `audit` 没有用于本次训练或选择。训练、选优、盲测各组上传者在本轮清单中互不重叠。相同赛事仍可能被不同人剪辑。各版使用相同的跟踪、标定和物理求解代码。

* **球心**使用 62 段实拍的 175 个运动球心和 15 个明确无球时刻。为每个标签找前后独立曝光。两轮均对最新帧和中间帧网络各训练 240 步，用运动方向反转、亮度变化和容易误认的局部图块增强训练。第一轮把 120 Hz 样本的最新帧命中从 91/95 降至 82/95。第二轮加强了原网络输出的约束，在开发画面上合成每帧移动 0.6 至 6 个输入像素的小球。选择第 240 步最新帧参数与初始值各占一半的版本。中间帧候选未超过原权重，保留原参数。[选择记录](ball-selection.json)
* **球台**使用 42 张完整台面和 5 张无台画面，每张保留原图并生成 39 个仿射、出画、遮挡或颜色增强版本。另有 320 个合成场景。前两轮在原有受控裁切测试中只通过 7/8 组。随后从 OpenTTGames 训练片 `game_1` 第 14、29、43、94、109、146 帧和对应官方台面掩膜生成 384 个侧拍样本，共 2,584 个训练样本。以带边界权重的二元交叉熵和 Dice 损失训练。最终选择第四轮 900 步训练过程中的第 600 步。第一至第四轮的学习率依次为 0.00035、0.00014、0.00017、0.00035，分别训练 900、650、800、900 步。[各轮参与比较的权重与逐项结果](table-selection.csv)

OpenTTGames 和 RacketVision 用于回归检查，没有将测试片或其标注输入训练。根据回退现象调整过训练方法，这些检查不能作为全新盲测。

## 独立视频与网络输出

固定权重后，评估来自 24 位新上传者的 [24 段比赛](test/sources.csv)，共 2,676 帧。取样和[人工标注](test/labels.csv)沿用上一轮的 3.8 秒片段和约 1.8 秒固定帧方法。排除一段使用餐桌和矿泉水瓶代替标准球台与球网的影像。另选 6 位上传者的 [8 段实际出画视频](cropped/sources.csv)，共 909 帧，至少两个台角仍可判读。[18 个可见角](cropped/labels.csv)只用于检查可见范围，不推断画外真值。标注者没有查看模型预测。

### 球心网络

下表单独检查最新帧输出，尚未合并中间帧、运动轮廓和轨迹信息。命中门槛为原画面对角线的 0.82%，至少 3 像素。外部比赛使用 10 像素。无球误报的分母只包括确认无活动球的时刻。

| 样本 | 命中 | 位置超差 | 漏检 | 无球误报 |
| --- | ---: | ---: | ---: | ---: |
| 选优组 | 59 → 62 / 155 | 67 → 58 | 29 → 35 | 4 → 3 / 8 |
| 24 段新比赛 | 58 → 61 / 116 | 41 → 32 | 17 → 23 | 6 → 3 / 6 |
| RacketVision | 46 → 48 / 106 | 49 → 40 | 11 → 18 | 16 → 10 / 19 |
| OpenTTGames test_2，120 Hz | 91 → 90 / 95 | 1 → 0 | 3 → 5 | 无负例 |

选优组另有一个无球时刻缺少独立曝光。盲测组中间帧输出维持 61/116。最新帧错认减少，漏检增多。多帧跟踪可以补回其中一部分。相邻帧之间有关联，不能把它们视为独立比赛。

### 台面分割与四角

调用项目的 ONNX 浏览器工作线程和检测器。在固定帧计算掩膜与手标四边形的交并比，逐图等权平均。另取前后约 0.225 秒、0.45 秒的帧，共五帧进行快速标定。受控裁切在原图左右各裁去一个角，各边至少保留一半且不少于 18 像素。正确标定要求平均和最大角点误差分别在原图对角线的 0.6% 和 1.2% 内。此测试不经过整段视频的镜头切分。

| 样本 | 平均掩膜 IoU | 正确标定 | 误标 |
| --- | ---: | ---: | ---: |
| [选优组原图](check-tables.csv) | 23.5% → 60.9% | 8 → 8 / 17 | 0 → 0 |
| 选优组受控裁切 | 24.1% → 60.5% | 11 → 13 / 34 | 0 → 1 |
| [盲测原图](test-tables.csv) | 19.3% → 48.4% | 2 → 2 / 11 | 0 → 0 |
| 盲测受控裁切 | 19.7% → 47.4% | 1 → 1 / 22 | 1 → 1 |

选优组受控裁切的缺角深度中位数为 3 像素。按裁后对角线 0.6% 平均、1% 最大误差并要求角点确实落到画外，命中从 10/34 到 12/34。台面掩膜提供位置线索，四边和球网仍需独立复核。

OpenTTGames 的 `test_2` 和 `test_3` 各取 24 个有标注帧，掩膜平均 IoU 从 95.6%、96.5% 降到 94.6%、93.5%。Chrome 受控裁切的 8 组多帧标定仍全部通过，整条端线不可见的 2 组均放弃标定。

## 完整浏览器导入

按[上一轮评分方法](../ball-tracking/highlights/README.md)计算。球路投影允许深度待定的候选，不能作为三维球速和旋转真值。

| 完整导入 | 球心命中 | 位置超差 | 漏检 | 无球误报 | 完整台面正确标定 | 候选球路投影命中 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| [选优 32 段](check-after.csv) | 83 → 83 / 155 | 10 → 12 | 62 → 60 | 1 → 1 / 9 | 8 → 9 / 17 | 33 → 36 / 155 |
| [新比赛 24 段](test/after.csv) | 64 → 66 / 116 | 8 → 8 | 44 → 42 | 1 → 1 / 6 | 3 → 3 / 11 | 1 → 1 / 116 |
| RacketVision 5 段 | 80 → 81 / 106 | 16 → 16 | 10 → 9 | 5 → 5 / 19 | 未评分 | 未评分 |

对照数据见[选优组](../ball-tracking/highlights/final.csv)的 `check` 行和[新比赛](test/before.csv)。新比赛中有球标注的 16 段按每段等权，球心命中率从 50.9% 增至 52.4%。未发现新的完整台面误标。选优组完整台面误标仍为 3 段，局部遮挡或出画的可评分帧中误标从 1 增至 2。新比赛的 9 个遮挡帧中，两个版本均有 1 帧的可见台角吻合，另 8 帧放弃标定。

真实出画挑战集[重训前](cropped/before.csv)和[重训后](cropped/after.csv)均有 1/8 段在固定帧的可见角吻合，其余 7 段未建立相机。三组共 64 段，7,166 帧。没有候选飞行通过程序的三维物理核验。新视频没有独立的三维真值，现有结果不足以证明球速、旋转或深度更准确。

## 复测

使用 Python 3.12、PyTorch 2.6.0+cu118、NumPy 1.26.4、OpenCV 4.11.0、Pillow 13.0、ONNX 1.17、ONNX Runtime 1.21.1、Node.js 24 和 Chrome。以下命令从仓库根目录运行。以 `work/base` 存放替换权重前的站点，或在当前 `dist` 副本中恢复 `52b9def` 的两个同名 ONNX 文件。训练输出使用单独目录。不同显卡和算子实现可能导致小幅差异。

```sh
python model/ball-tracking/temporal/prepare_highlights.py --clips HIGHLIGHTS --racketvision RACKETVISION --output work/ball-data
python model/ball-tracking/temporal/finetune_highlights.py --base work/base/assets/ballnet.onnx --cache work/ball-data --output work/ball --steps 240 --device cuda --conservative
python model/table-segmentation/finetune/prepare.py HIGHLIGHTS work/table.npz --seed 4139 --opentt OPENTT
python model/table-segmentation/finetune/train.py work/base/assets/tablenet.onnx work/table.npz work/table --seed 2731 --steps 900 --lr 0.00035
python model/ball-tracking/temporal/validate_highspeed.py --opentt OPENTT --models work/base/assets/ballnet.onnx dist/assets/ballnet.onnx
python model/ball-tracking/temporal/validate_highspeed.py --highlights TEST --models work/base/assets/ballnet.onnx dist/assets/ballnet.onnx
python model/table-segmentation/finetune/validate_masks.py OPENTT work/base/assets/tablenet.onnx dist/assets/tablenet.onnx
node model/table-segmentation/finetune/evaluate.cjs HIGHLIGHTS work/tables.json dist/assets/tablenet.onnx dist/assets
node model/table-segmentation/finetune/evaluate.cjs TEST work/test-tables.json dist/assets/tablenet.onnx dist/assets model/gpu-validation/test
node tests/capture-video-highlights.cjs TEST work/imports dist
python model/ball-tracking/highlights/score.py work/imports work/scores.csv --metadata model/gpu-validation/test
node tests/validate-video-crops.cjs OPENTT --check
node tests/validate-video-ball-broadcast.cjs RACKETVISION --check
```

将 `HIGHLIGHTS`、`TEST` 替换为与各自清单哈希匹配的本地无声片段目录，文件名为 BV 号加 `.mp4`。实际出画集的导入使用独立目录，评分时指定 `--metadata model/gpu-validation/cropped`。设置 `PYTHON` 可为 Node 指定 Python 路径。`OPENTT` 目录包含 `game_1`、`test_2`、`test_3` 的同名 MP4 和 ZIP，以及解压的 `test_2/ball_markup.json`。[外部样本说明](../real-video-validation.md)
