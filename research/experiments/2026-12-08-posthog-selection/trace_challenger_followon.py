"""Apply the precommitted second model and compare only after the independent replay opens."""
import argparse
import datetime as dt
import json
from pathlib import Path
import subprocess
import sys

from freeze_campaign import digest, predict_dir


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("data", type=Path)
    parser.add_argument("--out", type=Path, help="Evaluate a released follow-on panel using locally synchronized replays")
    args = parser.parse_args()
    code = Path(__file__).resolve().parent
    n = args.data / "night"
    f = n / "fresh-v2"
    lock_dir = n / "challenger-lock"
    lock = json.loads((lock_dir / "lock.json").read_text())
    decision = n / "trace-policy/decision.json"
    assert json.loads(decision.read_text()) == lock["decision"]
    assert digest(n / "finalist-lock/followon.json") == lock["followon_sha256"]
    assert digest(lock_dir / "predictions.json") == lock["predictions_sha256"]
    assert digest(code / "trace_retrieval_policy.py") == lock["scripts"]["trace_retrieval_policy.py"]
    subprocess.run([sys.executable, str(code / "trace_retrieval_policy.py"), str(args.data), str(f / "trace-challenger"),
                    "--decision", str(decision)], check=True, timeout=600)
    if args.out is None:
        return
    now = dt.datetime.now(dt.timezone.utc)
    if now < dt.datetime(2026, 12, 8, 5, 45, tzinfo=dt.timezone.utc):
        parser.error("The follow-on is still sealed")
    assert (n / "opened-followon").is_dir() and (n / "challenger-archive/verified.json").is_file()
    args.out.mkdir(exist_ok=True, parents=True)
    for ref in [lock["primary_comparator"], *lock["alternate_comparators"]]:
        spec = args.out / (ref + "-spec.json")
        spec.write_text(json.dumps(dict(primary_candidate="trace-challenger", reference=ref)))
        subprocess.run([sys.executable, str(code / "fresh_report.py"), str(spec), str(f / "blind-cases.json"),
                        str(n / "opened-followon"), str(args.out / (ref + ".json")),
                        "trace-challenger=" + str(f / "trace-challenger"), ref + "=" + str(predict_dir(f,ref)),
                        "--panel",str(n / "finalist-lock/followon.json"),"--commitments",str(lock_dir / "predictions.json"),
                        "--audit",str(n / "branch-audit.json")], check=True, timeout=420)


if __name__ == "__main__":
    main()
