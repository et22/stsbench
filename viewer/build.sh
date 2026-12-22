# Build the page's data. sh build.sh --all makes everything; sh build.sh --videos 100 is a quick
# version with fewer videos and without the optimal clips, which take about 80 min.
set -e
if [ "$1" = "--all" ]; then
    python fetch_clips.py
else
    python fetch_clips.py "$@"
fi
python run_clips.py
python run_tuning.py
python run_natural.py
if [ "$1" = "--all" ]; then
    python run_mei.py
fi
python build_site.py
