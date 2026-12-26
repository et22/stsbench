# Build the page's data. sh build.sh --all makes everything; sh build.sh --videos 100 is a quick
# version with fewer videos and without the optimal clips, which take about 80 min.
set -e
if [ "$1" = "--all" ]; then
    python3 fetch_clips.py
else
    python3 fetch_clips.py "$@"
fi
python3 run_clips.py
python3 run_tuning.py
python3 run_natural.py
if [ "$1" = "--all" ]; then
    python3 run_mei.py
fi
python3 build_site.py
