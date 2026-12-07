# The element a level from an element run was built from, by its code (difficulty or not):
#   python3 research/picker/element-of.py CODE… [--levels research/out/big-levels/levels.jsonl]
import base64, json, sys

args = sys.argv[1:]
levels = 'research/out/big-levels/levels.jsonl'
if '--levels' in args:
    i = args.index('--levels')
    levels = args[i + 1]
    del args[i : i + 2]

def bits(code):
    b = base64.urlsafe_b64decode(code + '=' * (-len(code) % 4))
    s = ''.join(f'{x:08b}' for x in b[1:])
    # The first three bits past the version byte are the difficulty (0 when the code has none).
    return s[3:].rstrip('0')

want = {bits(c): c for c in args}
for line in open(levels):
    l = json.loads(line)
    k = bits(l['code'])
    if k in want:
        print(want.pop(k), l['element'], l['size'], l['difficulty'], l['code'])
for c in want.values():
    print(c, 'not found')
