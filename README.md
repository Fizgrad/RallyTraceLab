# 拍迹实验室 · RallyTrace Lab

[打开中文版](https://fizgrad.github.io/RallyTraceLab/?lang=zh) · [Open in English](https://fizgrad.github.io/RallyTraceLab/?lang=en)

拍迹实验室是一个在浏览器运行的乒乓球模拟器。你可以固定来球，只更换套胶来比较速度、旋转和落点，也可以逐拍查看双人回合，或用手机当作球拍。右上角可切换中英文。

RallyTrace Lab is a browser-based table tennis simulator. Compare rubbers with the same incoming ball, inspect each stroke in a rally, or use your phone as a motion-tracked racket.

## 视频重建 / Video reconstruction

导入本地录像即可开始。浏览器会分析整段视频，从多帧识别台角和球网，按镜头跟踪球心，推断落台与击球并拟合三维球路。时间轴与原片同步，可选一段球路回放。在「观测点编辑」里可框选或按时间选中多个球心，批量移动、排除、恢复或删除，再撤销或重做。标定或深度约束不足的区间保留二维观测，可以补标台角、网点或落台帧。视频在本机处理。[打开视频重建](https://fizgrad.github.io/RallyTraceLab/?lang=zh#video)

Choose a local recording to analyse the full video. The browser estimates a camera from recurring table and net features, separates camera shots, tracks the ball and fits individual flights. Review inferred contacts or select observations on the source image to correct them in batches. The solver uses usable 40 mm ball outlines, gravity and drag with a zero-spin assumption. Metric accuracy depends on the camera, footage and flight model. [Open video reconstruction](https://fizgrad.github.io/RallyTraceLab/?lang=en#video)

导入录像后默认使用「AI 辅助识别」，也可在「识别方式」中切换为「常规识别」。球台模型（125 KB）从单帧分出台面，在源图像上用边线细化四角，再通过球网和多帧一致性校验机位。台面轮廓不清时，程序会沿两条白色边线寻找端线，并在后续画面重新核对四条边。球心模型（79 KB）结合连续三帧定位乒乓球；对录屏和低帧率素材，程序还会比较热力图候选与运动球形轮廓，识别相邻的重复画面。两者都在本机浏览器运行，首次使用 AI 会按需加载约 11 MB 的 WebAssembly 运行库。也可逐帧手动校正台角，或批量编辑球心。

Import a recording to start **AI-assisted detection** by default. A small RGB model segments the tabletop, and the app checks candidate corners against visible edges and across frames. A second model tracks the ball using three consecutive frames. For repeated exposures and lower frame rates, a temporal association step checks moving disc candidates against the heatmap peaks. Clearly resolved ball diameters yield individual 3D positions, shown as purple dots. Continuous flights require a separate physically consistent fit. Choose **Standard detection** to analyse a recording without downloading model weights. AI inference runs locally in a Web Worker using single-threaded WebAssembly. The provided weights carry CC BY-NC-SA 4.0 terms. [Table model and data](dist/assets/tablenet-NOTICE.txt) · [Ball model and data](dist/assets/ballnet-NOTICE.txt)

在 OpenTTGames 的两个固定机位测试片段各抽取 24 张有台面标注的画面，与标注对照，台面区域的平均交并比（IoU）分别为 95.6% 和 96.4%（上一版为 94.2% 和 93.4%）。在 107 张视角、颜色和遮挡变化更大的有台合成图上，平均交并比为 70.7%（上一版为 54.5%）。面积重合度和四角位置应分别核对。单目录像中的球速、深度与旋转仍受标定和可观测性限制。[OpenTTGames 数据和标注说明](https://lab.osai.ai/)

On 24 sampled frames of the 1920 × 1080 recording `test_2`, the four corners from the combined multi-frame fit differed from our manual reference by 2.4, 1.8, 3.2 and 7.5 source pixels. On `test_3`, 23 of 24 AI proposals passed image-edge checks, rising to 24 usable proposals with the standard fallback. These are fixed-camera image-plane checks. [Manual corner reference](tests/validate-video-flight.cjs)

在版本 `7a956dd` 将 30 秒的 `test_2` 整段导入桌面 Chrome，在 773 个有球标注帧上，AI 与常规识别分别有 745 帧和 426 帧的球心误差在 10 个原图像素以内。6 个无球标注帧中，两者分别有 4 帧和 1 帧误报。AI 模式得到 3.62 秒通过检查的三维球路。这段录像提供的是二维球心与事件标注。浏览器只能读取间隔画面时，仍可用 AI 识别台面，球心改用常规识别。

The local sequential reader uses WebCodecs with Mediabunny 1.66.5. Other browser-supported codecs fall back to the native media element. The bundled reader includes the Input, BlobSource, CanvasSink, MP4, QTFF, WEBM and MATROSKA exports. [Corresponding Mediabunny source](https://registry.npmjs.org/mediabunny/-/mediabunny-1.66.5.tgz) · [MPL 2.0 licence](dist/assets/Mediabunny-LICENSE.txt)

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
node tests/validate-flight.cjs /tmp/rallytrace-benchmarks/flight --check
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
