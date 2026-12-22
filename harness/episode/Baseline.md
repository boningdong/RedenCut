# Episode baseline, schedule v1

Measured on RedenCut `d879c67a14c20d1273e27ab427445b6f13f92a47` with the [episode benchmark](README.md).
Both runs used Apple M4, 24 GiB RAM, darwin 27.3.0, Docker 29.8.2, Node v24.14.0, Linux arm64 Electron production builds and a 1440 × 1000 window.
Image ID: `sha256:be9cfbdb712abecd35a273d90f9653a37dcbd2d2eaae4e615ae24a5e066c613f`.
Renderer SHA-256 before instrumentation: `295fa59386f9b30b1ca715853c984500cd1851d3648d244b868478e27122fd87`.
Instrumented SHA-256: `51c5debce20e662361236c2cb650d8badf120e88c3a35f6c565b7b14d1395e12`.
Schedule SHA-256: `50aba30b5c63293f585c819f1f0318937d36281582fad00c7eed6ce73cc793f5`.

Single runs, no warm-up beyond opening each fresh project.
These are comparison points on this machine; the existing performance budgets remain separate.
At 100% fit both projects used two overview canvases.
At 512× zoom each showed two detailed controls in the 1208 px viewport.
The rest of the mounted controls were offscreen.
The equivalent includes baked silence and measures redaction controls only.

| Metric                         |     Ordinary |   Equivalent |
| ------------------------------ | -----------: | -----------: |
| pausedOverview.zoomMs.p95      |        299.1 |        279.2 |
| pausedOverview.panMs.p95       |        139.7 |         65.6 |
| pausedOverview.frameMs.p95     |        215.3 |        228.4 |
| playingOverview.zoomMs.p95     |        828.1 |        774.4 |
| playingOverview.panMs.p95      |        165.5 |        140.2 |
| playingOverview.frameMs.p95    |        477.8 |        433.4 |
| pausedClose.zoomMs.p95         |        129.0 |        291.2 |
| pausedClose.panMs.p95          |         61.3 |         70.6 |
| pausedClose.frameMs.p95        |         67.9 |        116.5 |
| playingClose.zoomMs.p95        |        224.5 |        707.0 |
| playingClose.panMs.p95         |        175.8 |       1307.1 |
| playingClose.frameMs.p95       |        117.9 |        391.8 |
| drag.moveMs.p95                |         34.4 |         33.6 |
| drag.startMs.p95               |         32.6 |        116.1 |
| drag.endMs.p95                 |         31.8 |         40.9 |
| cancelMs.p95                   |         16.1 |        173.1 |
| previewStartMs.p95             |       1174.9 |       1803.5 |
| playheadMs.p95                 |        147.4 |         65.6 |
| sustainedFrameMs.p95           |        147.4 |         65.6 |
| seekMs                         |        221.9 |        278.2 |
| exportMs                       |      56895.0 |      31850.2 |
| peakHeapBytes                  |  225000000.0 |  225000000.0 |
| underruns                      |          0.0 |          0.0 |
| overviewDetail                 |          0.0 |          0.0 |
| closeDetail                    |         64.0 |        960.0 |

The 30-second preview windows had 549 and 988 observed playhead updates respectively.
Overview/detail rebuild counts were 0/0 and 0/0.
The full WAV exports contained 183936000 and 189000000 frames respectively.
Maximum absolute sample errors in the three checked windows were 0 and 0.
