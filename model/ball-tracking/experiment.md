# Ball-centre network comparison

The single-output model from the previous release predicts a heatmap of the ball in the most recent of three 480 × 270 grayscale exposures. Its convolutional stem receives current intensity and two signed frame differences. Four depthwise-separable residual blocks apply dilations of 1, 2, 3 and 2 at half resolution. A convolutional head outputs a 240 × 135 heatmap. All weights and the single threshold adjustment are included in the browser ONNX file.

The current graph also localises the middle exposure. [Dual-output training, architecture comparison and browser timings](temporal/README.md)

## Network-only comparison

The second recording column below is a collection of short fixed-camera tutorials. Seven clips from six sources contribute sparse ball labels. An eighth clip was reviewed for table geometry only. A hit requires at most 10 original pixels on 1080p OpenTTGames, or 1% of the native image diagonal in the tutorials. All four networks saw the same test inputs. The three newly trained networks used the same data, augmentation, seed and 1,200 optimizer steps.

| Network | Parameters | ONNX bytes | game_3 hits / 919 | Tutorial hits / 45 | Tutorial false positives / 25 empty exposures |
| --- | ---: | ---: | ---: | ---: | ---: |
| Previously released dilated CNN | 18,593 | 78,853 | 849 | 11 | 14 |
| Dilated CNN, expanded data | 18,593 | 79,604 | 898 | 28 | 6 |
| Two-resolution feature pyramid | 19,469 | 86,015 | 886 | 22 | 3 |
| Depthwise residual CNN | 6,349 | 33,965 | 897 | 31 | 1 |

We selected a score threshold for each new network by maximizing F0.5 on game_3, then ranked architectures by the equal-weight mean of F0.5 on game_3 and the tutorial development labels. The depthwise network scored 0.904. Its raw cutoff of 0.85 maps to the browser's existing 0.46 via a constant logit offset. Thresholded scores are uncalibrated. Holding the depthwise architecture, training budget and augmentations fixed, training on game_1 alone gave 36/45 tutorial hits, 9/25 empty-frame false alarms and F0.5 of 0.735. The expanded data produced 31/45, 1/25 and 0.820. The lower false-alarm rate came with a loss in visible-ball recall on this comparison.

On the frozen OpenTTGames test_2 regression the chosen network hit 745/773 and emitted on 0/6 explicitly empty frames. The previous network hit 747/773 and emitted on 4/6. On test_3 the counts were 120/120 and 115/120 respectively, with no annotated empty frames. These are single-frame network outputs before browser trajectory association. The developer set aided model selection. Its scores do not estimate accuracy across all training videos. The OpenTTGames recordings use similar camera geometry. [Detailed counts by recording](comparison.json)

## Browser file-import evaluation

Scores below compare the published web app at commit `02fa132` with the new default network and temporal association. A hit is within 1% of the native image diagonal on the tutorials, or 10 native pixels on the 1080p recordings. An alarm is a ball observation at a reviewed instant with no ball in play. Each source was imported through the browser's file input.

| Recording or group | Previous hits | New hits | Previous empty-frame alarms | New alarms |
|---|---:|---:|---:|---:|
| Earlier tutorial development clips | 36/45 | 38/45 | 10/25 | 2/25 |
| Three earlier held-out tutorials | 9/14 | 11/14 | 7/8 | 5/8 |
| Four new tutorials, first batch | 26/32 | 23/32 | 12/18 | 10/18 |
| Four additional clips, frozen before the final tracker check | 1/30 | 1/30 | 18/19 | 11/19 |
| OpenTTGames test_2, 30 seconds | 745/773 | 743/773 | 4/6 | 0/6 |
| OpenTTGames test_3, 15 seconds | 115/120 | 120/120 | — | — |
| OpenTTGames test_5, seconds 0–12 and 60–66, both models with corrected MP4 timestamps | 230/231 | 226/231 | — | — |

The model and tracker suppress more false alarms. Shallow camera angles and long white streaks remain difficult. The two positive clips of the final batch are separate recordings by Blasco88 in the same venue. Reviewers located the middle of distinguishable streaks, skipped occluded or ambiguous images and checked adjacent frames. The sparse samples are clustered by video. The second batch stayed unscored until the final selection. The first batch had already been scored with an intermediate tracker. [Eight source videos and all 99 reviewed timestamps](tutorial-holdouts.csv) · [Blasco88 backhand](https://commons.wikimedia.org/wiki/File:Reves_topspin.ogv) · [Blasco88 forehand](https://commons.wikimedia.org/wiki/File:Topspin_Drive.ogv)

On a desktop i9-13900K using single-threaded Chrome WebAssembly, the median ONNX time per three-frame input was 32.75 ms for the original, 33.20 ms for retrained dilated convolutions, 23.10 ms for the feature pyramid and 15.65 ms for the depthwise residual network. All four ran the same 32 real inputs after five warm-ups, rotating the order. For a 3.2-second robot-feed clip, four cold imports per configuration took median 6.20 and 4.44 seconds for the old and new defaults. Other hardware, resolutions and decoders can differ.

Stream-copy MP4 trims may retain hidden keyframes before zero. Frame-hash comparisons against the original `test_5` confirmed the displayed start of both extra windows. On the 60-second cut, correcting the reader's timestamps raised the old model from 0/94 aligned hits to 93/94. Both models in the table use the corrected timeline on that recording. The eight tutorial cuts start at zero.

## Reproduce

The frozen run used Python 3.10, NumPy 2.2.6, PyTorch 2.7.1+cu118 on a GTX 1080 Ti, FFmpeg 7.0.2 and ONNX 1.17.0. Pillow 9.0.1 decoded Gemini2 JPEGs. The data preparation script streams the selected interval of each OpenTTGames recording and downloads its official coordinates. The Gemini2 command fetches 707 unique JPEGs from a pinned revision. It preserves the published ordering and the three capture indices recorded in the provided sample list. Sparse no-ball recordings use the two nearest earlier saved frames. Run the commands below from this directory with a CUDA-capable PyTorch installation. [OSAI source and terms](https://lab.osai.ai/) · [Gemini2 source and terms](https://huggingface.co/datasets/bryce301best/pingpong-ball-dual-camera/tree/6a3c1063ba8c4a1f53d7b5effbdc57a0f2cc031c)

```sh
mkdir -p work
for source in game_1 game_2 game_3 test_2 test_3; do
  python prepare.py --opentt "$source" --output "work/$source.npz"
done
python prepare.py --gemini work/gemini2-images --output work/dual-train.npz
for architecture in dilated pyramid mobile; do
  python train.py --architecture "$architecture" \
    --train work/game_1.npz work/game_2.npz work/dual-train.npz \
    --validation work/game_3.npz --steps 1200 \
    --output "work/$architecture"
done
python train.py --architecture mobile --checkpoint work/mobile/model.pt \
  --evaluate work/test_2.npz work/test_3.npz --output work/frozen-evaluation
```

The extracted training intervals are 122 seconds from game_1 and 240 seconds from game_2. They contribute 838 and 3,691 usable labels. The new Gemini2 training subset contributes 225 labelled balls and 54 explicitly empty frames. game_3 supplies a separate 105-second selection interval with 919 visible and 13 empty samples. A label missing one coordinate is excluded. Unlabelled frames never count as empty. Synthetic defocused or motion-blurred balls and difficult negative crops are drawn only from the training material. The PyTorch checkpoint preserves the raw threshold. Export embeds the constant offset in ONNX.

The ONNX artifact and SHA-256 in the model notice identify the exact released weights. GPU kernels and software versions can affect retraining. An independent repeat with the same training data yielded 899/919 hits on game_3 compared with 897/919 from the released run. The held test videos, the uploader's personal clip and its annotations did not contribute training data or select an architecture. [Weight provenance and licences](../../dist/assets/ballnet-NOTICE.txt)

The tutorial evaluation accepts the original locally annotated cut clips. It uses the two preceding source frames, the annotated dimensions and only reviewed exposures. The clip filenames correspond to the `uid` in the local annotation manifest. Geometry-only clips contribute no ball labels.

```sh
python evaluate_tutorials.py --architecture mobile --checkpoint work/mobile/model.pt \
  --clips "/path/to/本地切片" --labels "/path/to/labels.json" \
  --output work/tutorial-scores.json
```
