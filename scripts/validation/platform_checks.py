"""Isolated local services for real delivery, duplicate and recovery checks."""

import json
import os
import shutil
import socket
import subprocess as sp
import sys
import time
from contextlib import ExitStack, contextmanager
from pathlib import Path
from tempfile import TemporaryDirectory
from uuid import uuid4

ROOT = Path.cwd()
TOOLS = ROOT / ".tools"


def ports(n):
    with ExitStack() as held:
        sockets = [held.enter_context(socket.socket()) for _ in range(n)]
        for s in sockets:
            s.bind(("127.0.0.1", 0))
        return [s.getsockname()[1] for s in sockets]


def stop(p):
    if p.poll() is None:
        p.terminate()
        try:
            p.wait(timeout=10)
        except sp.TimeoutExpired:
            p.kill()
            p.wait()


def launch(stack, log, cmd, cwd=ROOT, **env):
    f = stack.enter_context(log.open("a"))
    p = sp.Popen(cmd, cwd=cwd, env={**os.environ, **env}, stdout=f, stderr=sp.STDOUT)
    stack.callback(stop, p)
    return p


def wait(p, port):
    for _ in range(240):
        if p.poll() is not None:
            raise RuntimeError(f"Service exited on {port}")
        try:
            with socket.create_connection(("127.0.0.1", port), timeout=0.25):
                return
        except OSError:
            time.sleep(0.25)
    raise TimeoutError(port)


@contextmanager
def database():
    import pgserver

    with TemporaryDirectory(dir="/tmp") as tmp:
        pg = pgserver.get_server(Path(tmp))
        try:
            yield pg.get_uri()
        finally:
            pg.cleanup()


def postgres(folder):
    with database() as dsn:
        env = dict(os.environ, TEST_PILOT_DSN=dsn, AISLE_BROWSER_TEST="1")
        sp.run(
            [
                sys.executable,
                "-m",
                "pytest",
                "-q",
                "scripts/test_attribution.py",
                "scripts/test_stack.py",
                "scripts/test_stage5.py",
                "scripts/test_stage6.py",
                "AislePilot/tests/test_shared_sessions.py",
            ],
            env=env,
            check=True,
        )
        from aislerank.data.shared import connect
        from sqlalchemy import text

        with connect(dsn).connect() as db:
            print(
                "migration",
                db.scalar(text("select version_num from rank_schema_version")),
            )


def stream(folder):
    from aislerank.services.online import Online
    from confluent_kafka import Producer
    from confluent_kafka.admin import AdminClient, NewTopic

    src = TOOLS / "stream5"
    feast = TOOLS / "feast"
    deploy = ROOT / "AisleRank/deploy"
    java = next(feast.glob("lib/python*/site-packages/jdk4py/java-runtime/bin/java"))
    kafka = src / "kafka_2.13-3.9.0"
    lib = src / "apache-flink-libraries-1.20.1/deps/lib"
    with TemporaryDirectory() as tmp, ExitStack() as stack:
        root = Path(tmp)
        brokerport, ctl, flink, api, redis = ports(5)
        network = f"127.0.0.1:{brokerport}"
        conf = (
            (kafka / "config/kraft/server.properties")
            .read_text()
            .replace("localhost", "127.0.0.1")
            .replace("://:", "://127.0.0.1:")
            .replace(":9092", f":{brokerport}")
            .replace(":9093", f":{ctl}")
            .replace("/tmp/kraft-combined-logs", "broker-data")
        )
        (root / "broker.properties").write_text(conf)
        broker = [
            java,
            "-Xmx512m",
            "-XX:ActiveProcessorCount=2",
            "-Dkafka.logs.dir=.",
            "-Dlog4j.configuration=" + (kafka / "config/log4j.properties").as_uri(),
            "-cp",
            str(kafka / "libs/*"),
        ]
        sp.run(
            [
                *broker,
                "kafka.tools.StorageTool",
                "format",
                "-t",
                "A" + uuid4().hex[:21],
                "-c",
                "broker.properties",
            ],
            check=True,
            cwd=root,
        )
        cp = os.pathsep.join(
            map(str, [*lib.glob("*.jar"), src / "flink-kafka.jar", root])
        )
        (root / "Hourly.java").write_text(
            (deploy / "local/Hourly.java")
            .read_text()
            .replace("127.0.0.1:9092", network)
            .replace('"8081"', f'"{flink}"')
        )
        sp.run(
            [
                java,
                "-jar",
                src / "ecj.jar",
                "-17",
                "-proc:none",
                "-cp",
                cp,
                "Hourly.java",
            ],
            check=True,
            cwd=root,
        )

        def start(name, cmd, port=None, cwd=root, **env):
            p = launch(
                stack,
                folder / (name + ".log"),
                cmd,
                cwd,
                FEAST_USAGE="False",
                PYTHONPATH="",
                **env,
            )
            if port:
                wait(p, port)
            return p

        start("broker", [*broker, "kafka.Kafka", "broker.properties"], brokerport)
        admin = AdminClient({"bootstrap.servers": network})
        for topic in ["aisle-feedback", "aisle-hourly"]:
            admin.create_topics([NewTopic(topic, 1, 1)])[topic].result(25)
        start(
            "redis",
            [
                TOOLS / "validation/deps/bin/redis-server",
                "--port",
                str(redis),
                "--bind",
                "127.0.0.1",
                "--save",
                "",
            ],
            redis,
        )
        with database() as dsn:
            sp.run(
                [
                    sys.executable,
                    "-m",
                    "pytest",
                    "-q",
                    "AisleRank/tests/test_platform.py",
                    "AisleRank/tests/test_v5.py",
                ],
                env=dict(
                    os.environ,
                    TEST_RANK_DSN=dsn,
                    TEST_REDIS_URL=f"redis://127.0.0.1:{redis}/1",
                    TEST_KAFKA=network,
                ),
                check=True,
            )
        repo = root / "repo"
        repo.mkdir()
        for name in [
            "registry.db",
            "feature_store.yaml",
            "hourly.parquet",
            "online.db",
        ]:
            shutil.copy(ROOT / "data/processed/stage5/feast" / name, repo)
        start(
            "flink",
            [
                java,
                "-Xmx1g",
                "-XX:ActiveProcessorCount=2",
                "--add-opens=java.base/java.util=ALL-UNNAMED",
                "--add-opens=java.base/java.lang=ALL-UNNAMED",
                "-cp",
                cp,
                "Hourly",
                deploy / "flink.sql",
            ],
            flink,
        )

        def materialize():
            return start(
                "materialize",
                [feast / "bin/python", deploy / "local/stream.py"],
                RANK_FEAST_REPO=str(repo),
                KAFKA_BOOTSTRAP_SERVERS=network,
            )

        worker = materialize()
        start(
            "feast",
            [feast / "bin/feast", "serve", "-h", "127.0.0.1", "-p", str(api)],
            api,
            cwd=repo,
        )
        client = Online(f"http://127.0.0.1:{api}", 2)
        prod = Producer({"bootstrap.servers": network})
        uid = "sim-" + uuid4().hex
        now = int(time.time())

        def send(i, ts):
            prod.produce(
                "aisle-feedback",
                key=uid + str(i),
                value=json.dumps(
                    {
                        "user_id": uid,
                        "ts": ts,
                        "received": now,
                        "kind": "click" if i in (3, 4) else "impression",
                        "event_id": uid + str(i),
                    }
                ),
            )

        def verify(expected):
            assert prod.flush(5) == 0
            for _ in range(65):
                assert worker.poll() is None
                result = client.activity(uid)
                if result == expected:
                    return result
                time.sleep(1)
            raise AssertionError((result, expected))

        for i in [3, 1, 2, 3]:
            send(i, now)
        send(4, now - 7200)
        first = verify(0.5)
        stop(worker)
        send(5, now)
        worker = materialize()
        restored = verify(1 / 3)
        (folder / "stream.json").write_text(
            json.dumps({"duplicate": first, "restarted": restored})
        )
