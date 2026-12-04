# 拍迹实验室 · RallyTrace Lab

[打开中文版](https://fizgrad.github.io/RallyTraceLab/?lang=zh) · [Open in English](https://fizgrad.github.io/RallyTraceLab/?lang=en)

拍迹实验室是一个在浏览器运行的乒乓球模拟器。你可以固定来球，只更换套胶来比较速度、旋转和落点，也可以逐拍查看双人回合，或用手机当作球拍。右上角可切换中英文。

RallyTrace Lab is a browser-based table tennis simulator. Compare rubbers with the same incoming ball, inspect each stroke in a rally, or use your phone as a motion-tracked racket.

## 视频重建 / Video reconstruction

在顶部选择「视频重建」，导入本地固定机位录像或打开合成示例。先核对球台四角并确认标定，再跟踪选段。可以点击原片修正球心、量取清晰球径，并标记落台和击球帧。台面中心为坐标原点，三维回放与原片使用同一时间轴。[打开视频重建](https://fizgrad.github.io/RallyTraceLab/?lang=zh#video)

Open a local fixed-camera recording or the synthetic example. Confirm the four table corners, track a short interval and review the observations. A sharp 40 mm ball outline provides a metric depth estimate. For a flight fit, the solver uses the timed ball centres, usable diameters and any marked bounces with a gravity-and-drag model that assumes zero spin. The interface reports image reprojection error in pixels. Metric accuracy depends on the video, calibration and flight model. [Open video reconstruction](https://fizgrad.github.io/RallyTraceLab/?lang=en#video)

Run the end-to-end synthetic check with Chrome installed. To reproduce the real-video holdout, download the test_2 annotation archive and provide its ball markup file. The holdout compares six image positions against a fit using seven other frames. [OpenTTGames data and annotations](https://lab.osai.ai/)

```sh
node tests/validate-video-browser.cjs
node tests/validate-video-flight.cjs /path/to/ball_markup.json --check
```

## 手机挥拍 / Phone racket

在 GitHub Pages 版中，电脑打开「手机球拍 → 电脑大屏」，手机打开「手机控制器」。两台设备接入同一局域网，交换电脑邀请和手机回复两段配对文本。连上后在手机上水平校准，即可在电脑上看到球拍和球路。

On GitHub Pages, open **Phone racket → Computer display** on the computer and **Phone controller** on the phone. On the same local network, exchange the two pairing texts, then calibrate the phone on a level surface. Automatic QR pairing is also available when self-hosting the included Worker with its D1 database.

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
