#!/usr/bin/env python3
"""스토어 제출용 ZIP 만들기 (웨일, 엣지, 크롬 공통).
사용법: python3 scripts/package.py  →  dist/dual-sub-study-<버전>.zip
테스트 파일과 문서는 빼고 확장프로그램 동작에 필요한 파일만 넣습니다.
"""
import json
import os
import zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
INCLUDE = ['manifest.json', 'icons', 'src', 'lib']

with open(os.path.join(ROOT, 'manifest.json'), encoding='utf-8') as f:
    version = json.load(f)['version']

out_dir = os.path.join(ROOT, 'dist')
os.makedirs(out_dir, exist_ok=True)
out = os.path.join(out_dir, f'dual-sub-study-{version}.zip')

count = 0
with zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED) as z:
    for item in INCLUDE:
        path = os.path.join(ROOT, item)
        if os.path.isfile(path):
            z.write(path, item)
            count += 1
            continue
        for base, dirs, files in os.walk(path):
            dirs.sort()
            for name in sorted(files):
                if name.startswith('.'):
                    continue
                full = os.path.join(base, name)
                z.write(full, os.path.relpath(full, ROOT))
                count += 1

print(f'{out} ({count}개 파일, {os.path.getsize(out) / 1024 / 1024:.1f}MB)')
