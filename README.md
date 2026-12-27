# 拍迹实验室 · RallyTrace Lab

[打开中文版](https://fizgrad.github.io/RallyTraceLab/?lang=zh) · [Open in English](https://fizgrad.github.io/RallyTraceLab/?lang=en)

拍迹实验室是一个在浏览器运行的乒乓球模拟器。你可以固定来球，只更换套胶来比较速度、旋转和落点，也可以逐拍查看双人回合，或用手机当作球拍。右上角可切换中英文。

RallyTrace Lab is a browser-based table tennis simulator. Compare rubbers with the same incoming ball, inspect each stroke in a rally, or use your phone as a motion-tracked racket.

## 双人回合 / Rallies

双人回合在最后一拍后继续计算球的运动。球落在地胶上会反弹、滑动或滚动，直至球心停止移动且自旋消失。导入视频时，原片和重建观测保留原有时标。点击「从末段预测至静止」可从最后一个重建状态继续播放预测轨迹。停止位置和时间随地胶与基层而变，当前默认值是对普通室内运动地胶的估计。[地胶参数与实地标定方法](model/sports-floor.md)

After the last stroke, the rally follows the ball through floor bounces, sliding and rolling until both translation and spin stop. Imported footage and reconstructed samples keep their original timing. Choose **Predict from the last flight until rest** to extend the last reconstructed state with a predicted path. Stopping distance and time depend on the flooring and its backing. [Floor model and calibration](model/sports-floor.md)

## 视频重建 / Video reconstruction

**多球台选择**　自动分析和「识别四角」都从可确认边界的球台中，选择四角围成的图像面积最大的一张。检测到其他球台时，会排除只落在其他台面内的自动球心候选。球在台外或高处时仍可跟踪。切镜后重新选择，手动标定优先。相邻台面粘连、严重遮挡或多个球在空中交错时仍需核对。[物理模型、三维精度与改进顺序](model/physics-reconstruction-audit.md)

**Multiple tables**　Automatic analysis and single-frame detection select the largest detected playing surface by the area of its four projected corners. Automatic ball candidates on other tables are filtered out. Shots are evaluated separately and manual calibration takes priority. Check merged outlines, heavy occlusion and overlapping ball paths manually.

**桌面显示不全**　即使一两个台角在画面外，只要四条白边各有足够长的可见片段，自动分析和「识别四角」都可以沿白边推算交点。看到「自动标定（含画外台角）」时，请检查橙线是否沿短边、虚线是否贴合球网。若一整条边始终不可见，建议换用裁切前的原片，或在同一机位中挑选遮挡较少的画面手动标定。自动分析会合并同一机位的几帧画面，再回到原帧核对台边和球网。[实拍裁切、球心和落台对照](model/real-video-validation.md) · [遮挡测试与局限](model/occlusion-validation.md)

**Partial views**　When all four painted edges have measurable segments, the detector can locate up to two corners outside the frame. Check the orange end lines and dashed net projection. If a whole edge stays out of view, try the uncropped recording. Automatic analysis also combines short sequences from one camera and verifies the edges and net in the original frames. After a brief interruption, measured ball candidates are checked against motion on both sides of the gap. Frames without evidence stay empty.

导入本地录像即可开始。浏览器会分析整段视频，从多帧识别台角和球网，按镜头跟踪球心，推断落台与击球并拟合三维球路。时间轴与原片同步，可选一段球路回放。在「观测点编辑」里可框选或按时间选中多个球心，批量移动、排除、恢复或删除，再撤销或重做。标定或深度约束不足的区间保留二维观测，可以补标台角、网点或落台帧。视频在本机处理。[打开视频重建](https://fizgrad.github.io/RallyTraceLab/?lang=zh#video) [新增 200 个 B 站来源的逐片实测](model/ball-tracking/two-hundred/validation.md) · [百个 B 站来源的实拍回归](model/ball-tracking/hundred/validation.md) · [王皓与朱世赫等比赛片段的逐帧验证](model/ball-tracking/broadcast-validation.md)

Choose a local recording to analyse the full video. The browser estimates a camera from recurring table and net features, separates camera shots, tracks the ball and fits individual flights. Review inferred contacts or select observations on the source image to correct them in batches. A clear 40 mm ball outline or a tabletop contact can constrain depth. Metric accuracy depends on the camera calibration and which constraints are visible. [Open video reconstruction](https://fizgrad.github.io/RallyTraceLab/?lang=en#video) · [200-source browser validation](model/ball-tracking/two-hundred/validation.md)

视频标定结合球网和台面中线判断长宽，适用于正拍与侧拍。原片叠加的橙线应沿球员身后的两条短边，橙色虚线显示球网的模型投影。方向不对时，在「手动校正与选段」内点「交换球桌长宽方向」，也可在同一帧的球网上沿标两点。重新标定会保留原有球心观测。球员短暂挡住台角时，浏览器会用同一机位的可见台边和台外背景核对原有球桌位置。如果疑似外边的白线两侧还有同一片台面，程序会检查延伸的端线和另一侧外边，避免把双打中线当成台边。录制时可在回合前后留一小段四角可见的画面，方便自动或手动校正。

**提高当前镜头的精度**

1. 自动标定会用多帧白边和网带细化相机。已知焦距时，可在「手动校正与选段 → 相机参数」输入原图焦距、主点和一阶径向畸变 k₁，再确认标定。本机每种分辨率保存一组镜头参数，换镜头、变焦或裁切后要重新核对。
2. 若视频里有静放在台面上的 40 mm 球，展开「本镜头的球径与场地校正」。在至少三帧分别点「采样静置球」和球心。选清晰、不过曝的图像，尽量覆盖几个台面位置。校正只影响当前镜头的自动球径。没有静置球时，可在不同帧手动量取清晰球径或补标真实落台。
3. 有实测三维 CSV 和碰台前自旋时，可用「实测球路对照 → 导入自己的球路」估计球台恢复系数和动摩擦系数。检查结果后应用到单球实验，再在视频中点「读取单球场地参数」。这会复制空气密度和台面参数，拟合、试打和末段预测沿用同一组值。
4. 「本段旋转候选」会列出位置分歧和未通过核验的原因。通过核验且有相近解时，导入单球实验后可在「来球」里切换候选，比较同一球拍动作的回球变化。

**Calibration and uncertainty**　For a fixed shot, enter known intrinsics under **Camera parameters**. Use **Sample stationary ball** in at least three frames of a sharp 40 mm ball resting on the table to estimate automatic diameter bias. Copy air density and table properties from the single-shot lab if they match the recording. When several spins fit an accepted flight, the lab can replay alternative incoming states with their corresponding positions and velocities.

在「跳到球路」里选择一段。「将本段导入单球实验」用这段重建的来球试打，可以在「来球」页改变击球时刻和接球技术，也可以调整拍面、挥速和套胶，再算回球。「将本镜头导入双人回合」带入同一机位的各段球路、原片时间和接触事件，缺少观测的区间保留空缺。选段中有可接球的位置时，点击「模拟接球」可从该处的球速和自旋接着打一个模拟回合。导入保留轨迹的拟合等级和旋转估计状态。原片下方的速度选择器可按 0.25× 到 2× 同步播放视频及三维预览。

Use the orange short edges and dashed net projection to check orientation in end-on and side-on footage. In **Manual corrections and intervals**, swap table length and width or mark two points on the top of the net. Both actions keep the detected ball centres. During brief occlusions, visible rails and stationary texture away from the table can corroborate the camera measured in another frame. When the playing surface continues on both sides of a white line, calibration looks for the continuing end line and the opposite sideline before using the whole width. Record a clear view of all four corners before or after the rally when possible.

Select a flight to use its reconstructed incoming state in the single-shot lab or open the flights from the same camera shot in rallies. Change the contact time, receiving stroke or rubber in the single-shot lab. In rallies, choose a return strategy at an available receiving position to simulate subsequent shots. Imported data retain their fit quality and spin ambiguity. The video speed selector plays the source and its 3D replay together from 0.25× to 2×.

默认的「AI 辅助识别」使用约 52 KB 的双输出三帧球心网络，以及 125 KB 的球台分割网络。球台经过可见边线和多个时刻的检查。低帧率录像还会结合运动轮廓、跨帧位移和重复曝光来筛选球心。也可选「帧差与圆斑 + 球台边线与颜色」。模型按需加载，在本机浏览器运行。[GPU 微调与独立盲测](model/gpu-validation/README.md) · [139 个 B 站比赛来源的识别与回放对照](model/ball-tracking/highlights/README.md) · [球心模型训练记录](model/ball-tracking/temporal/README.md)

每段三维球路从初始位置、速度和旋转出发，按重力、空气阻力和马格努斯力积分。每段自由飞行内自旋保持不变，触拍和落台可改变自旋。求解器优先匹配人工球心、轮廓清晰可量径的球心，以及检测与外观一致的高置信球心。其余观测仍参与拟合，偏差很大的点影响受限。相邻两段若共享落台，会一起比较落台前后的速度与球台反弹模型。自动落台的时刻可在相邻曝光之间细化。人工标记的落台时刻保持固定。

选择一段，再展开「本段旋转候选」，可比较零旋、上旋、下旋、侧旋及混合旋转的每秒转数（r/s）、可靠球心的重投影误差和拟合代价。上下旋相对该段水平行进方向定义，侧旋绕台面竖直轴，沿水平行进方向的旋转分量假设为零。几组旋转都能解释画面时，界面会标明无法区分。原片上的金线显示模型投影，青色观测点保留在原位置。三维回放中，证据充分的球路显示为青色实线，证据较弱的物理候选显示为玫红虚线。紫点表示由球径独立估计的位置。缺少可靠深度时，选段会标出参考深度假设，球速仅对通过检查的球路显示。

Each replay integrates gravity, aerodynamic drag and Magnus lift. Spin stays constant during each free flight and can change at contact. The fit prioritizes manually marked or corroborated ball centres and usable diameters, limits the influence of outliers, and checks adjacent flights against the table rebound model at a shared bounce. Expand **Spin candidates for this flight** to compare fitted rates in rev/s, trusted-centre reprojection errors and scores. Multiple spins can fit a single camera view. The replay marks that ambiguity and assumes zero spin about the horizontal direction of travel. Gold shows the model projected onto the original footage. The 3D view shows accepted flights in solid cyan, provisional physical fits in dashed pink and independent diameter observations in purple. Only accepted fits supply speed. Both detection models run locally. [Ball weights and data](dist/assets/ballnet-NOTICE.txt) · [Table weights and data](dist/assets/tablenet-NOTICE.txt)

在新增 B 站盲测的 11 个完整台面固定帧上，GPU 微调后台面区域的平均交并比（IoU）从 19.3% 提高到 48.4%。在 OpenTTGames 两个固定机位测试片段上各取 24 帧，分别从 95.6% 和 96.5% 降至 94.6% 和 93.5%。面积重合度和四角位置应分别核对。单目录像中的球速、深度与旋转仍受标定和可观测性限制。[OpenTTGames 数据和标注说明](https://lab.osai.ai/)

In the [GPU fine-tuning evaluation](model/gpu-validation/README.md), the new TableNet localized the playing surface more accurately on independent match highlights. Calibration still depends on the painted edges, net direction and a stable camera. [Manual corner reference](tests/validate-video-flight.cjs)

在版本 `7a956dd` 将 30 秒的 `test_2` 整段导入桌面 Chrome，在 773 个有球标注帧上，AI 与常规识别分别有 745 帧和 426 帧的球心误差在 10 个原图像素以内。6 个无球标注帧中，两者分别有 4 帧和 1 帧误报。AI 模式得到 3.62 秒通过检查的三维球路。这段录像提供的是二维球心与事件标注。浏览器只能读取间隔画面时，仍可用 AI 识别台面，球心改用常规识别。

The local sequential reader uses WebCodecs with Mediabunny 1.66.5. Other browser-supported codecs fall back to the native media element. The bundled reader includes the Input, BlobSource, CanvasSink, MP4, QTFF, WEBM and MATROSKA exports. [Corresponding Mediabunny source](https://registry.npmjs.org/mediabunny/-/mediabunny-1.66.5.tgz) · [MPL 2.0 licence](dist/assets/Mediabunny-LICENSE.txt)

三维留出检验使用 SpinDOE 实测轨迹。用已知参数的虚拟相机把球心投到画面，提供稀疏的理想球径，从每四个内部采样中留出一个。求解器只看其余帧，分别估计零旋转和自由旋转候选的起点与初速，再预测留出时刻的三维位置。这个检验衡量已知标定条件下的轨迹反演。真实视频还包含球心检测、轮廓和相机标定误差。[实测数据](https://github.com/cogsys-tuebingen/spindoe/tree/ebc8a9eac32e42cdbe2978767ef0134d67dfc123/data/trajectories) · [校验脚本](tests/validate-video-spin.cjs)

113 段中，新旧求解器通过了相同的 73 段。519 个留出点的三维位置误差中位数从 7.93 mm 降到 6.59 mm，P90 从 30.01 mm 降到 28.97 mm。新求解器中有 65 段也存在可行的零旋解。在这 463 个共同留出点上，零旋解与搜索旋转解的误差中位数分别为 25.27 mm、6.18 mm，P90 为 77.56 mm、25.97 mm。73 段中 71 段仍有旋转歧义。采用候选与标记球独立测量的横向角速度矢量偏差中位数为 42.13 r/s。

另一次受控试验给每个可用球径都增加 0.5 px。用五个独立静置球投影估计共同偏差后，未穿过虚拟网且两次均通过的 67 段、482 个留出点上，位置误差中位数由 171.90 mm 降到 6.37 mm。没有落台且只保留零个或一个球径时，两组都没有放行球速。实际轮廓还受压缩、拖影和曝光影响。[对照口径与局限](model/physics-reconstruction-audit.md)

Run the end-to-end synthetic check with Chrome installed. To reproduce the real-video holdout, download the test_2 annotation archive and provide its ball markup file. The holdout compares six image positions against a fit using seven other frames. [OpenTTGames data and annotations](https://lab.osai.ai/)

```sh
node tests/validate-video-browser.cjs
node tests/validate-video-flight.cjs /path/to/ball_markup.json --check
```

## 手机挥拍 / Phone racket

两台设备连入同一 Wi-Fi。在电脑上打开「手机球拍 → 电脑大屏」，用手机系统相机扫描二维码并打开链接。手机会自动连接，在手机上完成水平校准后即可挥拍。二维码 3 分钟内有效，一次可连接一台手机。GitHub Pages 版通过 PeerJS Cloud 交换加密的连接信息，连上后拍面和球路数据通过局域网直传。[打开电脑大屏](https://fizgrad.github.io/RallyTraceLab/?lang=zh#phone-display)

挥拍后可以在出手的位置和角度停住。手机检测到减速并停稳后，将速度归零并校正等待确认期间的漂移。如果静止时的加速度偏差能解释一次短挥结束时的残余速度，还会修正这次挥拍的终点。电脑显示手机估计的拍位。再次挥拍会恢复跟踪。位置是从校准点积分得到的相对估计，多次挥拍累积的位置误差可用「位移归零」校正。点「球拍视窗 → 网页全屏」可放大预览，手机横放或竖放均会重新构图。

On the same Wi-Fi, open **Phone racket → Computer display**, scan its QR code with the phone camera and open the link. The controller connects automatically. Tap the calibration button on the phone to enable its sensors. GitHub Pages uses PeerJS Cloud for the encrypted pairing exchange. Racket and ball data travel over a direct local WebRTC connection. The self-hosted Worker uses its own pairing endpoint. Manual pairing is available if the signaling service is unreachable.

Hold the phone still at the end of a stroke, including with the face tilted. After detecting braking and rest, the tracker zeros the velocity and corrects drift accumulated while confirming the stop. If the resting accelerometer bias explains the residual speed of a short stroke, the tracker also refines the estimated endpoint. Position is relative to calibration. Recentring corrects accumulated position error across strokes. Choose **Full screen** in the racket preview to fill the viewport in portrait or landscape.

## 本地运行 / Run locally

From the repository root, serve the static site and open [localhost:8000](http://localhost:8000/).

```sh
python3 -m http.server 8000 --directory dist
```

Run the tests with Node.js 24.

```sh
node --test tests/*.test.cjs
```

## GitHub Pages

Changes pushed to `main` run the tests and deploy the browser files and bilingual rally videos. You can also start a deployment manually from [GitHub Actions](https://github.com/Fizgrad/RallyTraceLab/actions/workflows/pages.yml).

## 实测数据与复核 / Measured-data validation

在单人界面的「对照实测球路」中可以查看 SpinDOE 的三条原始球路，也可以导入自己的球心坐标与三轴自旋。对照视图和发布检查共用同一套预测代码。前七帧用于估计平移速度，其余位置用于检验预测。球馆数据需先独立标定台面坐标、长度和时间。

In the single-shot view, **Compare measured flight** plots measured and predicted trajectories. Import a local `t,x,y,z` CSV in seconds and metres and enter measured spin components in rev/s. Use a right-handed table frame with X towards the opponent and Z up. The three bundled records are from [SpinDOE](https://github.com/cogsys-tuebingen/spindoe/tree/ebc8a9eac32e42cdbe2978767ef0134d67dfc123/data/trajectories), distributed under the [original Apache licence](dist/assets/SpinDOE-LICENSE.txt).

Reproduce the release checks against the immutable source data with the following commands. The thresholds in the validation scripts detect software regressions on these fixed datasets. Field accuracy for an individual player's racket, stroke or phone requires separate measurements.

```sh
python3 tests/fetch-benchmarks.py /tmp/rallytrace-benchmarks
node tests/validate-contacts.cjs /tmp/rallytrace-benchmarks/rackets --check
node tests/validate-flight.cjs /tmp/rallytrace-benchmarks/flight --check --compare-launch
node tests/validate-video-spin.cjs /tmp/rallytrace-benchmarks/flight --check
node tests/validate-video-sensitivity.cjs /tmp/rallytrace-benchmarks/flight --check
node tests/validate-video-diameter.cjs
python3 model/extract-rally-cadence.py /tmp/rallytrace-benchmarks/cadence --check
```

### 手机惯性定位回放 / Inertial endpoint replay

用 Ruhr Hand Motion Catalog 中两位受试者（4 和 12）双手各 90 次搬运圆柱体的记录，检验约 25 cm 移动后的相对位置。Xsens 以 100 Hz 记录传感器数据，六台 Vicon 相机以 250 Hz 提供独立终点。此离线评估报告位移长度绝对误差的中位数和第 90 百分位，并单独报告高度误差、算法判定停稳的次数，以及触发位置不确定提示的次数。快速搬运动作中出现的较大误差也计入统计。[论文及实验方法](https://pmc.ncbi.nlm.nih.gov/articles/PMC12290106/) · [数据档案](https://osf.io/j3qc8/)

Download and extract `Ruhr_HandMotion_CenterOutTask.tar.gz` (SHA-256 `ebcde74b260f4a1e7b57ce0bb626bb6ee0703e6ba75c258267211933da3d8c79`). Pass the directory containing `ExcludedTrials.txt` and `Output/measurement` to the command below. It runs locally with Node.js 24 and its standard library. An optional second argument selects a different tracker module for a paired comparison. [Archive metadata](https://api.osf.io/v2/files/68960c8dee9fc1bd9ef62e6f/)

```sh
node tests/validate-phone-catalog.cjs /path/to/Ruhr_HandMotion_CenterOutTask
```

Within each hand session, the last 1.5 s of recording 0 supply the level calibration. Each remaining trial starts with a fresh tracker using that calibration. In chronological recording order, the script identifies the target and its zero-based repetition, applies the authors’ optical and inertial exclusion lists, and requires both markers at both ends. Over each 35-frame endpoint window the marker midpoint must stay within 3 mm of its coordinate-wise median. The tracker receives Xsens gyroscope readings and fused attitude for both replays. One uses gravity-free acceleration rotated into device axes, and the other uses total acceleration. The optical marker midpoints supply the reference displacement length and change in height. The results characterize handheld transfers using this instrument and these two participants. Testing browser sampling, phone hardware and racket strokes requires separate recordings.

351 次有效搬运的光学起终点距离中位数为 24.70 cm。下表比较每次估计距离与光学距离之差的绝对值，单位为 cm。旧版对应 `db76266`，统计包含触发位置不确定提示的全部试次。

| 加速度输入 / Acceleration input | 旧版中位 / Baseline median | 新版中位 / Revised median | 旧版 P90 / Baseline P90 | 新版 P90 / Revised P90 |
| --- | ---: | ---: | ---: | ---: |
| 去重力 / Gravity-free | 2.08 | 1.45 | 59.57 | 59.57 |
| 含重力 / Including gravity | 1.83 | 1.33 | 54.21 | 54.21 |
