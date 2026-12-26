set -eu

if [ "$#" -eq 0 ]; then
  echo "Usage: bun run serial <command> [args...]" >&2
  exit 64
fi

common=$(git rev-parse --path-format=absolute --git-common-dir)
exec lockf -k -t 300 "$common/ui-lab-heavy.lock" "$@"
