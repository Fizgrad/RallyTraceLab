# 拍迹实验室 · RallyTrace Lab

[打开中文版](https://fizgrad.github.io/RallyTraceLab/?lang=zh) · [Open in English](https://fizgrad.github.io/RallyTraceLab/?lang=en)

拍迹实验室是一个在浏览器运行的乒乓球模拟器。你可以固定来球，只更换套胶来比较速度、旋转和落点，也可以逐拍查看双人回合，或用手机当作球拍。右上角可切换中英文。

RallyTrace Lab is a browser-based table tennis simulator. Compare rubbers with the same incoming ball, inspect each stroke in a rally, or use your phone as a motion-tracked racket.

## 视频重建 / Video reconstruction

导入本地录像即可开始。浏览器会分析整段视频，从多帧识别台角和球网，按镜头跟踪球心，推断落台与击球并拟合三维球路。时间轴与原片同步，可选一段球路回放。在「观测点编辑」里可框选或按时间选中多个球心，批量移动、排除、恢复或删除，再撤销或重做。标定或深度约束不足的区间保留二维观测，可以补标台角、网点或落台帧。视频在本机处理。[打开视频重建](https://fizgrad.github.io/RallyTraceLab/?lang=zh#video)

Choose a local recording to analyse the full video. The browser estimates a camera from recurring table and net features, separates camera shots, tracks the ball and fits individual flights. Review inferred contacts or select observations on the source image to correct them in batches. The solver uses usable 40 mm ball outlines, gravity and drag with a zero-spin assumption. Metric accuracy depends on the camera, footage and flight model. [Open video reconstruction](https://fizgrad.github.io/RallyTraceLab/?lang=en#video)

The local sequential reader uses WebCodecs with Mediabunny 1.66.5. Other browser-supported codecs fall back to the native media element. The bundled reader includes the Input, BlobSource, CanvasSink, MP4, QTFF, WEBM and MATROSKA exports. [Corresponding Mediabunny source](https://registry.npmjs.org/mediabunny/-/mediabunny-1.66.5.tgz) · [MPL 2.0 licence](dist/assets/Mediabunny-LICENSE.txt)

Run the end-to-end synthetic check with Chrome installed. To reproduce the real-video holdout, download the test_2 annotation archive and provide its ball markup file. The holdout compares six image positions against a fit using seven other frames. [OpenTTGames data and annotations](https://lab.osai.ai/)

```sh
node tests/validate-video-browser.cjs
node tests/validate-video-flight.cjs /path/to/ball_markup.json --check
```

## 手机挥拍 / Phone racket

两台设备连入同一 Wi-Fi。在电脑上打开「手机球拍 → 电脑大屏」，用手机系统相机扫描二维码并打开链接。手机会自动连接，在手机上完成水平校准后即可挥拍。二维码 3 分钟内有效，一次可连接一台手机。GitHub Pages 版通过 PeerJS Cloud 交换加密的连接信息，连上后拍面和球路数据通过局域网直传。[打开电脑大屏](https://fizgrad.github.io/RallyTraceLab/?lang=zh#phone-display)

挥拍后可以在出手的位置和角度停住。手机根据短时间内的加速度和转动判断是否停稳，随后将速度归零，电脑保留最后的拍位。再次挥拍会恢复跟踪。位置是从校准点积分得到的相对估计，多次挥拍累积的位置误差可用「位移归零」校正。点「球拍视窗 → 网页全屏」可放大预览，手机横放或竖放均会重新构图。

On the same Wi-Fi, open **Phone racket → Computer display**, scan its QR code with the phone camera and open the link. The controller connects automatically. Tap the calibration button on the phone to enable its sensors. GitHub Pages uses PeerJS Cloud for the encrypted pairing exchange. Racket and ball data travel over a direct local WebRTC connection. The self-hosted Worker uses its own pairing endpoint. Manual pairing is available if the signaling service is unreachable.

Hold the phone still at the end of a stroke, including with the face tilted. Once the accelerometer and rotation readings settle, the tracker zeros the velocity and holds the measured position until the next movement. Position is relative to calibration. Recentring corrects accumulated position error across strokes. Choose **Full screen** in the racket preview to fill the viewport in portrait or landscape.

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
