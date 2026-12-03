"""Companion to the multi-teacher distillation guide. Run each stage in the same directory."""

import argparse
import json
import re
from contextlib import ExitStack
from decimal import Decimal
from pathlib import Path
from uuid import uuid4

from datasets import load_dataset
from grad import Grad, OnPolicyDistiller, TrainerTeacher
from grad.recipes import GRPORecipe

BASE = "qwen/qwen3-4b"
SOURCES = {
    "math": ("openai/gsm8k", "main", "740312add88f781978c0658806c59bc2815b9866", "test"),
    "extraction": (
        "rajpurkar/squad",
        "plain_text",
        "7b6d24c440a36b6815f21b70d25016731768db1f",
        "validation",
    ),
}
DATA = Path("recipe-data.json")
TEACHERS = Path("teachers.json")
STUDENT = Path("student.json")


def save(path, value):
    pending = path.with_suffix(".tmp")
    pending.write_text(json.dumps(value, indent=2), encoding="utf-8")
    pending.replace(path)


def examples(domain, rows, count):
    selected, seen = [], set()
    for row in rows.shuffle(seed=42):
        question = row["question"]
        key = question if domain == "math" else row["context"]
        if key in seen:
            continue
        seen.add(key)
        if domain == "math":
            prompt = f"{question}\nReturn only the final number."
            answers = [row["answer"].rsplit("####", 1)[1].strip()]
        else:
            prompt = f"Passage: {row['context']}\nQuestion: {question}\nCopy only the answer span."
            answers = row["answers"]["text"]
        selected.append({"prompt": prompt, "answers": answers})
        if len(selected) == count:
            return selected
    raise ValueError(f"{domain} has fewer than {count} distinct examples")


def prepare():
    if DATA.exists():
        print(f"Using existing {DATA}")
        return
    domains = {}
    for domain, (repo, config, revision, held_out) in SOURCES.items():
        splits = load_dataset(repo, config, revision=revision)
        train = examples(domain, splits["train"], 80)
        domains[domain] = {
            "expert": train[:64],
            "student": [row["prompt"] for row in train[64:]],
            "eval": examples(domain, splits[held_out], 16),
        }
        print(f"{domain}: 64 specialist rows, 16 student prompts, 16 held-out rows")
    save(DATA, {"run": uuid4().hex[:12], "domains": domains})


def specialists(client, data):
    refs = json.loads(TEACHERS.read_text()) if TEACHERS.exists() else {}
    for domain, rows in data["domains"].items():
        if domain in refs:
            continue
        name = f"grpo-{domain}-{data['run']}"
        records = [
            {
                "messages": [{"role": "user", "content": r["prompt"]}],
                "expected_output": r["answers"][0],
            }
            for r in rows["expert"]
        ]
        dataset = client.datasets.push(name, records, idempotency_key=f"{name}-data")
        validator = "final_number" if domain == "math" else "exact_match"
        recipe = GRPORecipe(
            model=BASE,
            validator=validator,
            thinking="off",
            group_size=4,
            max_tokens=64,
            max_steps=8,
        )
        run = client.runs.create(
            name=name,
            dataset=dataset,
            recipe=recipe,
            max_cost_usd=25,
            idempotency_key=f"{name}-run",
        ).wait()
        artifact = run.artifact
        if artifact is None:
            raise RuntimeError(f"Run {run.id} ended without an artifact")
        refs[domain] = artifact.ref
        save(TEACHERS, refs)
        print(domain, artifact.ref)


def distill(client, data, refs):
    if STUDENT.exists():
        print(f"Using {json.loads(STUDENT.read_text())}")
        return
    artifacts = {d: client.artifacts.get(refs[d]) for d in data["domains"]}
    if any(a.base_model != BASE or a.format != "peft_lora" for a in artifacts.values()):
        raise ValueError(f"Use PEFT LoRA specialists trained from {BASE}")
    with ExitStack() as sessions:
        student = sessions.enter_context(client.trainers.create(model=BASE, max_cost_usd=5))
        student.wait_ready()
        drivers = {}
        for domain, artifact in artifacts.items():
            teacher = sessions.enter_context(
                client.trainers.create(model=artifact, mode="sample", max_cost_usd=5)
            )
            teacher.wait_ready()
            drivers[domain] = OnPolicyDistiller(
                student, TrainerTeacher(teacher, weights="current"), mode="reverse_kl"
            )
        for start in range(0, 16, 4):
            for domain, driver in drivers.items():
                prompts = data["domains"][domain]["student"][start : start + 4]
                driver.step(
                    prompts, sample={"max_tokens": 64, "temperature": 1.0, "thinking": "off"}
                )
        ref = student.export(name=f"generalist-{data['run']}").result().ref
        save(STUDENT, ref)
        print(ref)


def correct(domain, answer, references):
    if domain == "math":
        number = answer.strip()
        if not re.fullmatch(r"[+-]?(?:[0-9]+|[0-9]{1,3}(?:,[0-9]{3})+)(?:\.[0-9]+)?", number):
            return False
        return Decimal(number.replace(",", "")) == Decimal(references[0].replace(",", ""))
    return answer.strip() in references


def evaluate(client, data, refs):
    student_ref = json.loads(STUDENT.read_text())
    domains = data["domains"]
    tasks = {d: r["eval"] for d, r in domains.items()}
    tasks["general"] = [
        {"prompt": "Spell the word 'cat' backwards. Reply with only the word.", "answers": ["tac"]},
        {
            "prompt": "Return the lowercase spelling of SUN. Reply with only the word.",
            "answers": ["sun"],
        },
    ]
    models = [("base", BASE, tasks), ("student", student_ref, tasks)]
    models += [("specialist", refs[d], {d: tasks[d]}) for d in domains]
    scores = {domain: {} for domain in tasks}
    for label, model, tests in models:
        with client.trainers.create(model=model, mode="sample", max_cost_usd=5) as session:
            session.wait_ready()
            for domain, rows in tests.items():
                hits = 0
                for row in rows:
                    chat = [{"role": "user", "content": row["prompt"]}]
                    batch = session.sample(
                        [chat], max_tokens=64, temperature=0, thinking="off"
                    ).result()
                    sample = batch.results[0].samples[0]
                    answer = (sample.message or {}).get("content") or sample.text
                    hits += correct(domain, answer, row["answers"])
                scores[domain][label] = f"{hits}/{len(rows)}"
    print(f"{'Task':12} {'Base':>8} {'Specialist':>12} {'Student':>10}")
    for domain, result in scores.items():
        print(
            f"{domain:12} {result['base']:>8} {result.get('specialist', '—'):>12} {result['student']:>10}"
        )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("stage", choices=["prepare", "specialists", "distill", "evaluate"])
    stage = parser.parse_args().stage
    if stage == "prepare":
        prepare()
        return
    data = json.loads(DATA.read_text())
    with Grad() as client:
        if stage == "specialists":
            specialists(client, data)
        else:
            refs = json.loads(TEACHERS.read_text())
            if stage == "distill":
                distill(client, data, refs)
            else:
                evaluate(client, data, refs)


if __name__ == "__main__":
    main()
