# 拍迹实验室 · RallyTrace Lab

[打开中文版](https://fizgrad.github.io/RallyTraceLab/?lang=zh) · [Open in English](https://fizgrad.github.io/RallyTraceLab/?lang=en)

拍迹实验室是一个在浏览器运行的乒乓球模拟器。你可以固定来球，只更换套胶来比较速度、旋转和落点，也可以逐拍查看双人回合，或用手机当作球拍。右上角可切换中英文。

RallyTrace Lab is a browser-based table tennis simulator. Compare rubbers with the same incoming ball, inspect each stroke in a rally, or use your phone as a motion-tracked racket.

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
