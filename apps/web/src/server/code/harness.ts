// Coding exercises (Step 47): the Python harness that runs inside the sandbox.
//
// It loads the learner's code into its own namespace, calls the entry function
// on each test's arguments (a deep copy, so one test can't change the next
// one's input) and writes one line per test: a per-run nonce, then JSON with the
// returned value or the error. It never sees the expected values; those are
// compared outside (compare.ts). Learner output is swallowed so it can't flood
// the channel; anything it writes directly is ignored unless it carries the
// nonce, and even then it can only report values, not credit.

export const HARNESS_PY = String.raw`
import copy, json, os, sys, traceback

NONCE = sys.argv[1]

def emit(obj):
    os.write(1, (NONCE + json.dumps(obj) + "\n").encode())

def describe(e):
    line = None
    for frame in traceback.extract_tb(e.__traceback__):
        if frame.filename == "solution.py":
            line = frame.lineno
    text = type(e).__name__ + (": " + str(e) if str(e) else "")
    return (text if line is None else text + " (line " + str(line) + ")")[:300]

def as_json(value):
    def convert(v):
        if isinstance(v, (set, frozenset)):
            try:
                return sorted(v)
            except TypeError:
                return list(v)
        raise TypeError("returned a " + type(v).__name__ + ", which can't be compared; return numbers, strings, lists or dicts")
    return json.loads(json.dumps(value, default=convert, allow_nan=False))

class Sink:
    def write(self, s):
        return len(s)
    def flush(self):
        pass

with open("/run/spec.json") as f:
    spec = json.load(f)
with open("/run/solution.py") as f:
    source = f.read()

sys.stdout = Sink()
sys.stderr = Sink()
namespace = {"__name__": "solution"}
try:
    exec(compile(source, "solution.py", "exec"), namespace)
    fn = namespace.get(spec["entry"])
    if not callable(fn):
        raise NameError("Define a function named " + spec["entry"])
except BaseException as e:
    emit({"load": describe(e)})
    os._exit(0)

for i, args in enumerate(spec["inputs"]):
    try:
        emit({"i": i, "ok": True, "value": as_json(fn(*copy.deepcopy(args)))})
    except BaseException as e:
        emit({"i": i, "ok": False, "error": describe(e)})
os._exit(0)
`;
