# V2.2 performance

Measured with `npm run benchmark` on Windows x64, Node 24.16.0 and an AMD Ryzen 7 5825U. The script runs the production domain modules with 7,151 ECB and 9,567 NBU records. Measurements exclude browser rendering, file import and worker startup. Each case warms up before taking its median.

| Case                                                                             |    Median | Samples |
| -------------------------------------------------------------------------------- | --------: | ------: |
| Reconstruct 5 years                                                              |   0.29 ms |       5 |
| Reconstruct 10 years                                                             |   0.13 ms |       5 |
| Reconstruct 20 years                                                             |   0.17 ms |       5 |
| Reconstruct 30 years                                                             |   0.51 ms |       5 |
| Compare 366 candidate starts over 30 years                                       | 330.98 ms |       5 |
| Compare 30 years of scenarios with 72 event uncertainties and an uncertain start | 764.18 ms |       3 |
| Index both market snapshots                                                      |  14.53 ms |       5 |
| Advanced bounds over 10 years with sparse evidence                               | 874.28 ms |       3 |

Of the 366 candidate starts, 347 produced complete estimates. The remaining candidates encounter a missing historical valuation. The stress case ranked 73 input dimensions, including the first-date window. The early stress-case measurement was about 1.1 seconds. Reusing the central projection for compatible variants and caching date valuations brought that measured case under 0.8 seconds. These results describe the tested inputs and machine. A browser worker keeps both calculation workflows off the UI thread.

## Taharri V3 verification

Rebuilt commit `2bfd538` and V3 locally with Node 24.16.0 on Windows x64. These are medians from consecutive benchmark runs on the same machine.

| Case                                               |      V2.2 |        V3 |
| -------------------------------------------------- | --------: | --------: |
| Compare 366 candidate starts over 30 years         | 151.43 ms | 158.32 ms |
| Scenarios and 72 event uncertainties               | 305.68 ms | 318.65 ms |
| Prepare market indexes                             |   4.82 ms |   0.69 ms |
| Advanced bounds over 10 years                      | 313.91 ms | 317.71 ms |
| Cold index and lookup for one additional FX series |         — |   3.71 ms |
| GBP scenario comparison over 20 years              |         — | 160.65 ms |

V3 indexes FX lazily on the first relevant lookup. The standalone file grew from 1,090,022 bytes to 2,161,213 bytes with the new FX snapshots, languages, inlined branding and fonts. The worker receives only the supplementary FX snapshot selected by the annual calculation.

In Chromium on the same machine, seven alternating offline file opens per release measured median first contentful paint of 108 ms for V2.2 (104–144 ms) and 136 ms for V3 (128–144 ms). These timings describe the tested machine and browser.
