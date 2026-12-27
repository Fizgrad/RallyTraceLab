# Three-exposure ball localisation

The [GPU fine-tuning report](../../gpu-validation/README.md) describes the current weights. The architecture and earlier training results below refer to the dual-head baseline at `52b9def`. Use the graph from that revision to reproduce the historical measurements.

The default ONNX graph returns two measurements from three consecutive, independently decoded exposures. Its last-exposure head contains the previous release's 6,349 trained parameters. The new 2,013-parameter head localises the ball in the middle image, where the next exposure is available to distinguish a passing ball from an edge or reflection. It has an 8-channel strided convolution, a 12-channel convolution, three depthwise-separable residual blocks with dilation 1, 2 and 3, and a one-channel output. The middle head receives luminance, both signed differences from its neighbours and the smaller of those differences.

The input named `frames` is uint8 grayscale in presentation order with shape `[1,3,270,480]`. Both outputs contain float logits with shape `[1,135,240]`. Output `heatmap` belongs to the newest frame and `middle` to the preceding distinct exposure. The browser reads the middle head on clips with at least 1/48 s either side of that exposure. It checks the subpixel maximum against measured image changes, temporal continuity and existing observations before accepting it. It measures ball diameter independently. The 52,093-byte ONNX file contains the score shifts mapping the raw cutoffs of 0.85 and 0.89 to the browser threshold of 0.46. The frozen SHA-256 is `516df4def1d095d2aaa750769cc3b236702914aa963c1c6dc0d221182e95ab5f`. [Model weights](../../../dist/assets/ballnet.onnx) · [Data and weight notice](../../../dist/assets/ballnet-NOTICE.txt) · [Chronology and gap-filling tests](../../../tests/video-ai.test.cjs)

## Sources and architecture comparison

The new head used 87 distinct uploader groups for training. The previous 100-source study contributed 43 groups with 362 ball centres and 21 empty exposures. The new 200-source study contributed 44 groups with 309 ball centres and 6 empty exposures. Two sets of 450 centred, labelled triplets from the OpenTTGames game_1 and game_2 recordings supplemented these examples. The causal head retained the weights trained with OpenTTGames and the Gemini2 dual-camera dataset. Full source recordings are kept separately. [Source links, clip hashes and folds](sources.csv) · [Exact input frame indices and native coordinates](exposures.csv) · [Original causal training](../experiment.md)

Both studies use the first eight hex digits of SHA-256 over UTF-8 `rtl200-ball-v1/` followed by the uploader group. A value divisible by four assigns that group to validation. Reviewers supplied the reference coordinates and visible/empty classifications. Missing, ambiguous, held and stationary labels were excluded. The 26 validation groups supplied 157 visible balls and 77 empty middle exposures. The selected middle head hit 136 balls, emitted a wrong position on 10 visible exposures and emitted on 3 empty exposures. Twenty-one visible exposures contributed either a miss or a misplaced detection. The two-headed graph retains the last-exposure map for the existing tracker.

We first compared the published causal network, a 480-wide fine-tuned variant and a 640-wide dual-resolution variant with a native detail branch. The 480 and 640 models both increased network-only recall from 90/110 to 95/110 on the previous study's uploader-held validation subset. Default Chrome file imports on that subset gave 103/111 for the original and 102/111 for each replacement, with 0/78 false alarms for all three. The different network and browser denominators reflect the image history required by each predictor. These results motivated keeping the existing causal head.

After freezing the ball model, we evaluated the remaining 72 development source videos in the new study. Forty-five had reviewed visible balls. None shared an uploader with the ball training folds. Of 408 labelled centres, 398 had an independent three-image window for every head being compared. The threshold and selected weights remained fixed. A hit required a native-image error within 0.82% of the original diagonal, with a minimum of 3 pixels. The per-video average gives each video with positive labels equal weight. These figures describe the heads before trajectory association. This external subset contained no explicitly empty exposures. [Per-video comparisons](external-heads.csv)

| Head | Input width | Correct / 398 | Wrong position on visible frames | Mean per-video recall |
| --- | ---: | ---: | ---: | ---: |
| Published last-exposure network | 480 | 288 | 75 | 67.47% |
| Fine-tuned last-exposure network | 480 | 297 | 56 | 70.34% |
| Dual-resolution last-exposure network | 640 | 294 | 58 | 69.85% |
| Middle-exposure network trained on previous Bilibili development sources and OpenTTGames | 480 | 294 | 23 | 68.79% |
| Frozen middle-exposure network including new Bilibili development sources | 480 | 328 | 13 | 79.45% |

## Chrome inference latency

Chrome 158 ran the default ONNX Runtime Web WASM SIMD provider on one thread on a Core i9-13900K. Each of three rounds used five warmups, then alternated model order for 36 recorded inputs from the 18 older validation sources. Timing covered ONNX inference for the full output graph. Concurrent source decoding and clip imports occupied this machine throughout these measurements. The data describe offline processing under that load. The source browser's capture, resizing, geometry and rendering add work beyond these timings. [Individual timings, model checksums and throughput](latency.json) · [Timing frames](timing-inputs.csv)

| Round | Prior median / 95th percentile | Frozen median / 95th percentile | Prior / frozen mean throughput |
| --- | --- | --- | --- |
| 1 | 116.8 / 253.2 ms | 166.9 / 415.9 ms | 7.70 / 5.07 inputs/s |
| 2 | 133.4 / 196.7 ms | 186.6 / 283.0 ms | 7.54 / 5.63 inputs/s |
| 3 | 150.7 / 224.3 ms | 218.5 / 300.8 ms | 6.26 / 4.48 inputs/s |

After the bulk clip imports and source decodes finished, two further rounds used the same 36 triplets, warmups, machine and browser backend. Other workstation processes were still active. These graph-only timings exclude decoding, ball association, table detection and 3D fitting. [Per-input times and system load](latency-post-batch.json)

| Post-batch round | Prior median / 95th percentile | Frozen median / 95th percentile | Prior / frozen throughput |
| --- | --- | --- | --- |
| 1 | 15.6 / 16.8 ms | 21.3 / 22.4 ms | 64.0 / 46.7 inputs/s |
| 2 | 15.4 / 16.8 ms | 20.9 / 21.6 ms | 64.8 / 47.8 inputs/s |

## Reproduce

Run the commands from this directory. The recorded environment used NumPy 2.2.6, PyTorch 2.7.1+cu118 on a GTX 1080 Ti, FFmpeg 4.4.2 and ONNX 1.17.0. The first command checks the video hashes, extracts the listed distinct frame triplets and produces the timing inputs. The training command loads only the causal parameters from the deployed graph, initialises a fresh middle head with seed 40571, and optimises it with AdamW for 950 steps. It checks steps 460, 710 and 950 on the uploader-held validation data. The selection score is the average per-video recall minus 0.55 times the empty-frame emission rate and 0.12 times the wrong-position rate on visible frames. The selected checkpoint was step 950. Retraining can vary slightly across CUDA kernels and software versions.

```sh
python prepare.py --previous-root /path/to/previous-100 --new-root /path/to/new-200 --output work/triplets
python ../prepare.py --opentt game_1 --output work/game_1.npz
python ../prepare.py --opentt game_2 --output work/game_2.npz
python train_centered.py --triplets work/triplets --game1 work/game_1.npz --game2 work/game_2.npz \
  --causal-onnx ../../../dist/assets/ballnet.onnx --output work/checkpoints
git show b10e4bf:dist/assets/ballnet.onnx > work/original.onnx
node benchmark.cjs work/original.onnx ../../../dist/assets/ballnet.onnx work/triplets/latency-inputs.bin work/latency.json
```

A separate run starting from the public exposure ledger reproduced the input binary SHA-256 and selected step 950 with cutoff 0.89. It again hit 136/157 visible centres and emitted on 3/77 empty frames. It returned seven misplaced detections on visible frames, compared with ten for the frozen weights. The supplied ONNX and its checksum identify the network used in the browser benchmark.
