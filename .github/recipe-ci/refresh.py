import datetime,hashlib,json,os,shutil,subprocess,tarfile,zipfile
from pathlib import Path
target=os.environ['TARGET']
source='92e09374e6d22d525ec6c409a0da9d5de3cbe9c8'
out=Path('out')
out.mkdir()
previous=Path('previous')
record=target+'.json'
prior=json.loads((previous/record).read_text())
name=prior['file']
assert prior['target']==target and prior['releaseVersion']=='0.1.6'
assert prior['sourceCommit']=='1a2afd65de2242978901b26c2e1a012f1fa05950'
def digest(path):
    with path.open('rb') as f:
        return hashlib.file_digest(f,'sha256').hexdigest()
assert digest(previous/name)==prior['sha256']==json.loads(Path('.github/recipe-ci/base.json').read_text())[name]
science=prior['science']
assert digest(previous/science['file'])==science['sha256']
shutil.move(previous/science['file'],out/science['file'])
src='src/workflows/unified/activity-view.ts'
web='web/.next-release'
root=Path('payload')
root.mkdir()
manifest={k:v for k,v in prior.items() if k not in ('file','sha256')}
def update(old):
    assert json.loads(old)==manifest
    manifest.update(sourceCommit=source,builtAt=datetime.datetime.now(datetime.timezone.utc).isoformat(timespec='milliseconds').replace('+00:00','Z'))
    return json.dumps(manifest,indent=2)+'\n'
with tarfile.open('seekbrain-0.1.6.tgz') as z:
    files=[f for f in z if f.isfile() and (f.name.startswith('package/'+web+'/') or f.name=='package/'+src)]
    z.extractall('fresh',members=files,filter='data')
fresh=Path('fresh/package')
assert (fresh/src).read_bytes()==Path(src).read_bytes()
assert (fresh/web/'BUILD_ID').read_text().strip()
assert any('keepRecipes:!0' in p.read_text() for p in (fresh/web/'static/chunks/app').glob('page-*.js'))
assert any('keepRecipes' in p.read_text() for p in (fresh/web/'server/app').glob('page*.js'))
if name.endswith('.zip'):
    with zipfile.ZipFile(previous/name) as old, zipfile.ZipFile(out/name,'w',zipfile.ZIP_DEFLATED,compresslevel=6) as new:
        count=0
        for entry in old.infolist():
            n=entry.filename.replace(chr(92),'/')
            if n.startswith('app/'+web+'/') or n=='app/'+src: continue
            if n=='bundle.json':
                new.writestr(n,update(old.read(entry)))
                count+=1
            else:
                new.writestr(entry,old.read(entry))
        assert count==1
        for f in fresh.rglob('*'):
            if f.is_file(): new.write(f,'app/'+str(f.relative_to(fresh)))
    with zipfile.ZipFile(out/name) as z:
        assert z.testzip() is None
        assert z.read('app/'+src)==Path(src).read_bytes()
        assert z.read('app/'+web+'/BUILD_ID')==(fresh/web/'BUILD_ID').read_bytes()
else:
    subprocess.run(['tar','-xzf',previous/name,'-C',root],check=True)
    bundle=root/'bundle.json'
    bundle.write_text(update(bundle.read_bytes()))
    shutil.rmtree(root/'app'/web)
    shutil.move(fresh/web,root/'app'/web)
    shutil.copyfile(fresh/src,root/'app'/src)
    if target=='linux-x64':
        import urllib.request,time
        proc=subprocess.Popen([root/'runtime/node/bin/node',root/'app/bin/seekbrain.mjs','web','--cwd',str(root.resolve()),'--port','38817'],start_new_session=True)
        try:
            for _ in range(80):
                assert proc.poll() is None
                try:
                    with urllib.request.urlopen('http://127.0.0.1:38817/',timeout=3) as r:
                        assert r.status==200 and b'<html' in r.read()
                    print("Production Web smoke test passed")
                    break
                except OSError: time.sleep(0.5)
            else: raise RuntimeError("Web UI timeout")
        finally:
            if proc.poll() is None: os.killpg(proc.pid,15)
            proc.wait(timeout=12)
    subprocess.run(['tar','-czf',out/name,'-C',root,'.'],check=True)
    subprocess.run(['tar','-tzf',out/name],check=True,stdout=subprocess.DEVNULL)
sha=digest(out/name)
(out/(name+'.sha256')).write_text(sha+'  '+name+'\n')
(out/record).write_text(json.dumps(dict(manifest,file=name,sha256=sha),indent=2)+'\n')
print('Checked',name,sha)
