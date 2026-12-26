# STSBench viewer

A web page that shows what the pretrained 3D CNN-5 encoding model (`dorsal_stream_simple3d5`) predicts for each of the 2,244 neurons:

- **Five-frame clips**: the ten highest and ten lowest predicted responses to natural clips, at most one clip per video, and a histogram of all of them (about 8,000 clips from 2,000 videos).
- **Whole clips over time**: the prediction along longer clips, for the ten highest and ten lowest clip averages out of 46.
- **Tuning curves**: drifting gratings, plaids, random dots, a drifting square, drifting images and still gratings, with the pattern/component classification.
- **Optimal clip**: the five-frame clip found by gradient ascent.

Everything on the page is a model prediction, not a recording. [This write-up](https://research.gorislavets.com/stsbench-viewer/writeup/) goes through three neurons.

## Open it

The page's data (`site/data/` and `site/clips/`, 145 MB) is not in git. Build it as described below. If the repository has a [release](https://github.com/et22/stsbench/releases) with `stsbench_viewer_data.zip`, you can unpack that into `viewer/site/` instead. Then, from the root of the repository:

```
python3 -m http.server 8000 --bind 127.0.0.1 --directory viewer/site
```

and open http://localhost:8000. `http://localhost:8000/#n=2117&mode=tune` links to one neuron and one tab (`five`, `time`, `tune`, `mei`). After replacing the data, reload the page without the cache.

## Build the data

This needs `ffmpeg` and `curl`, the packages below, and three files, placed as the main README says: the two dorsal stream pickles from Kaggle in `dataset/` and `dorsal_stream_simple3d5_64_none.pth` in `encoding/checkpoints/`. The STSBench videos are not needed.

```
pip install -r requirements.txt pyyaml pytest
cd viewer
sh build.sh --videos 100
```

This is the quick version, with 100 videos instead of 2,000 and without the optimal clips. It takes about 15 minutes on a laptop, half of it downloads. `sh build.sh --all` makes the full page in about 3 hours, half of it downloads. All steps run on a CPU and can be run one by one:

| Step | Makes | Time |
|---|---|---|
| `fetch_clips.py` | the natural clips, from the list in `clips.csv` | 3 min, and 4 min per 100 videos |
| `run_clips.py` | predictions along the 46 longer clips | 1 min |
| `run_tuning.py` | responses to 48,864 parametric stimuli, tuning statistics | 6 min |
| `run_natural.py` | predictions and optical flow of the five-frame clips | 2 min |
| `run_mei.py` | optimal clips; can be stopped and resumed | 80 min |
| `build_site.py` | `site/data/` and `site/clips/` | 3 min |

If `encoding/logs/dorsal_stream_simple3d5_64_none_test.npy` exists (`encoding/test.py` writes it), the neurons are sorted by test $R^2$, otherwise by reliability.

`python3 -m pytest` checks the stimuli and the statistics, and recomputes what the page shows for three neurons. After changing classes in `site/index.html` or `site/app.js`, rebuild `site/style.css` with `npm install && npm run css`.

## Method

- **Input**: 24 fps, 640 x 360, the crop of `encoding/dataloader.py`, 64 x 64 pixels, five frames. The model is loaded from `encoding/model.py`.
- **Units**: responses are predicted z-scores. They have no absolute zero, so preferred directions and indices are measured from the prediction for a blank grey screen. Parametric stimuli use 10.08 video pixels per degree (`px_per_deg` in the neuron table).
- **Temporal frequency**: gratings and plaid components above 10 Hz are left out, because they come close to aliasing at 24 fps.
- **Pattern and component cells**: 120 degree plaids, partial correlations over 12 directions, criterion 1.28 (Movshon et al. 1985; [Smith, Majaj and Movshon 2005](https://doi.org/10.1038/nn1382)). Among the 1,330 neurons with a grating direction index of at least 0.3 this gives 192 pattern, 462 component and 676 unclassified cells.
- **Optimal clips**: grey-scale, at the contrast of the median natural clip, best of two random starts, in the style of [Walker et al. 2019](https://doi.org/10.1038/s41593-019-0517-x). Another contrast or a longer search can give other clips.
- **Flat neurons**: 15 neurons have readout weights close to zero in the released checkpoint, so their prediction is about 0 for any input. The page says so.
- **Natural clips**: the first seconds of Wikimedia Commons videos, not the egocentric videos of STSBench. The four clips from one video are not independent. Commons re-encodes and removes files now and then, so a rebuild can differ slightly from an older one.

## Sources and licences

The code here is under the repository's MIT License. The neural data are from the STSBench dataset. The natural clips are by Wikimedia Commons authors, under CC0, public domain, CC BY or CC BY-SA: `fetch_clips.py` reads each file's licence and author from Commons, and the page lists them at the bottom. Keep that list when you share the data, and keep clips made from CC BY-SA videos under CC BY-SA. The fonts, Inter and Plus Jakarta Sans, are under the SIL Open Font License (`site/fonts/`). The icons are from Hugeicons (MIT).
