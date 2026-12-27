# Multiscale table segmentation experiment

This candidate reads a single 256 × 144 RGB frame. A four-resolution convolutional encoder uses 12, 20, 32 and 48 channels and depthwise-separable convolutions. The decoder upsamples and concatenates the corresponding encoder features. Three heads predict the playing surface, visible corners and end lines. The retired experimental graph was 82,051 bytes with SHA-256 `6a6a558a9153bc3fc1bf5e794086039ff4bec25ca9f23f338e58b2c27a6fcbfc`. To evaluate a fresh candidate, use the second-stage export from [training](train.py).

The first stage used 49 sources from the earlier Bilibili development set, the OpenTTGames game_1 and game_3 masks, and perspective-augmented synthetic tables. The second stage added 68 development sources from the new study. Both ran AdamW for steps 0 through 900. A further 20 old and 72 new development sources were reserved for checks. The 60 sealed videos in the new study were excluded from the table experiment. The supervision distinguishes partial corner annotations, verified empty scenes, complete quadrilaterals and segmentation-only samples. [Native annotations and assignments](samples.csv) · [OpenTTGames frame list](opentt-frames.json) · [Public dataset](https://github.com/maudzung/TTNet-Real-time-Analysis-System-for-Table-Tennis-Pytorch)

Of the 72 new check videos, 21 supplied four visible reference corners. On those frames mean mask IoU rose from 0.208 to 0.643. The number of accurate quadrilaterals recovered from just the mask rose from 0 to 4. With the site's full table detector the count stayed at 10 of 21. The check used maximum corner error below the larger of five native pixels and one percent of frame width, allowing cyclic or reversed corner order for this experiment. In complete video imports BV1yW4y1X7iD and BV1qb411h75z also produced spurious camera solutions with the candidate. The release retains the existing table weights. The video benchmark uses its own stricter, diagonal-based criteria and records camera abstentions separately. [Per-frame measurements](checks.csv) · [Release table weights](../../../dist/assets/tablenet.onnx)

| Additional segmentation check | Frames | Published mask IoU | Candidate mask IoU |
| --- | ---: | ---: | ---: |
| OpenTTGames test_2 | 24 | 0.956 | 0.929 |
| OpenTTGames test_3 | 24 | 0.965 | 0.943 |
| Synthetic challenge | 120 | 0.656 | 0.890 |

## Reproduction

Use the original field of view for both Bilibili clip directories. Run from this directory with FFmpeg, NumPy, OpenCV, Pillow, PyTorch, ONNX, Node.js and Chrome available. Stage two reads the checkpoint from stage one. The Chrome comparison uses the site's inference worker and detector on the same prepared check frames.

```sh
python synthetic.py work/synthetic
python prepare_opentt.py /path/to/opentt --output work/opentt
python prepare.py --old-clips /path/to/100/clips --new-clips /path/to/200/clips \
  --opentt work/opentt --synthetic work/synthetic/synth_train.npz --work work
python train.py --work work --stage 1
python train.py --work work --stage 2
node evaluate.cjs ../../../dist work/frames check work/baseline.json
node evaluate.cjs ../../../dist work/frames check work/candidate.json work/stage2.onnx
```
