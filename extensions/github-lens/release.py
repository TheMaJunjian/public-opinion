"""Run after node build.mjs and node build.mjs --reader. No keys needed."""
from pathlib import Path
import hashlib
import json
import re
import subprocess
import tempfile
import zipfile

root = Path(__file__).resolve().parent
assets = root.parents[1] / 'frontend/public/lens'
version = json.loads((root / 'package.json').read_text(encoding='utf8'))['version']
helpers = 'writer-key.mjs engine.mjs audit.mjs graph.mjs publisher.mjs server.mjs providers.mjs local.mjs vault.mjs Start.cmd Set-OpenAI.cmd Set-OpenAI.ps1'.split()
sums = []
with tempfile.TemporaryDirectory() as directory:
    stage = Path(directory)
    subprocess.run(['node', 'helper/production.mjs', stage/'插件', stage/'GitHub只读插件'], cwd=root, check=True)
    for edition, folder, instructions in [('reader','GitHub只读插件','只读版说明.txt'),('full','插件','使用说明.txt')]:
        manifest = json.loads((stage/folder/'manifest.json').read_text(encoding='utf8'))
        if manifest['version'] != version:
            raise ValueError('Rebuild both editions before packaging')
        output = assets / f'gonglun-{edition}-{version}.zip'
        files = [(p, p.relative_to(stage).as_posix()) for p in sorted((stage/folder).rglob('*')) if p.is_file()]
        files.append((root/instructions, instructions))
        if edition == 'full':
            files.extend((root/'helper'/name,'本机服务/'+name) for name in helpers)
        with zipfile.ZipFile(output,'w') as archive:
            for path,name in files:
                data = path.read_bytes()
                if path.suffix not in ['.onnx','.wasm'] and re.search(rb'sk-(?:proj-)?[A-Za-z0-9_-]{32,}|gh[pousr]_[A-Za-z0-9_]{30,}|-----BEGIN [A-Z ]*PRIVATE KEY-----',data):
                    raise ValueError(name)
                archive.writestr(zipfile.ZipInfo(name),data,compress_type=zipfile.ZIP_DEFLATED)
        sums.append(hashlib.sha256(output.read_bytes()).hexdigest()+'  '+output.name)
        print(output.name,round(output.stat().st_size/1048576,2),'MiB')
(assets/'SHA256SUMS.txt').write_text('\n'.join(sums)+'\n',encoding='utf8',newline='\n')
