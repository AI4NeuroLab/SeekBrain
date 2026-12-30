import datetime,hashlib,json,os,shutil,subprocess,tarfile,zipfile
from pathlib import Path
target=os.environ['TARGET']
source='99a17f960946b32b6d352abc92a09e2d24bd5072'
out=Path('out')
out.mkdir()
previous=Path('previous')
record=target+'.json'
prior=json.loads((previous/record).read_text())
name=prior['file']
assert prior['target']==target and prior['releaseVersion']=='0.1.6'
assert prior['sourceCommit']=='92e09374e6d22d525ec6c409a0da9d5de3cbe9c8'
def digest(path):
    with path.open('rb') as f:
        return hashlib.file_digest(f,'sha256').hexdigest()
assert digest(previous/name)==prior['sha256']==json.loads(Path('.github/recipe-ci/base.json').read_text())[name]
science=prior['science']
assert digest(previous/science['file'])==science['sha256']
shutil.move(previous/science['file'],out/science['file'])
src='src/workflows/unified/study-activity.ts'
web='web/.next-release'
root=Path('payload')
root.mkdir()
manifest={k:v for k,v in prior.items() if k not in ('file','sha256')}
def update(old):
    assert json.loads(old)==manifest
    manifest.update(sourceCommit=source,builtAt=datetime.datetime.now(datetime.timezone.utc).isoformat(timespec='milliseconds').replace('+00:00','Z'))
    return json.dumps(manifest,indent=2)+'\n'
assert b'simpleCommandLabel' in Path(src).read_bytes()
def verify(old):
    assert hashlib.sha256(old.replace(bytes([13,10]),bytes([10]))).hexdigest() == '12b70ee2463f17cfe9a7859137387fe39832a171fd4f5f6e3d4abab44c379214'
if name.endswith('.zip'):
    with zipfile.ZipFile(previous/name) as old, zipfile.ZipFile(out/name,'w',zipfile.ZIP_DEFLATED,compresslevel=6) as new:
        count=0
        for entry in old.infolist():
            n=entry.filename.replace(chr(92),'/')
            if n=='app/'+src:
                verify(old.read(entry))
                new.writestr(n,Path(src).read_bytes())
                continue
            if n=='bundle.json':
                new.writestr(n,update(old.read(entry)))
                count+=1
            else:
                new.writestr(entry,old.read(entry))
        assert count==1
    with zipfile.ZipFile(out/name) as z:
        assert z.testzip() is None
        assert z.read('app/'+src)==Path(src).read_bytes()
        assert z.read('app/'+web+'/BUILD_ID').strip()
else:
    subprocess.run(['tar','-xzf',previous/name,'-C',root],check=True)
    bundle=root/'bundle.json'
    bundle.write_text(update(bundle.read_bytes()))
    verify((root/'app'/src).read_bytes())
    shutil.copyfile(src,root/'app'/src)
    assert (root/'app'/web/'BUILD_ID').read_text().strip()
    if target=='linux-x64':
        (Path('test-app')/'tests').mkdir(parents=True)
        (Path('test-app')/'src').symlink_to((root/'app/src').resolve())
        shutil.copyfile('tests/study-activity.test.mjs','test-app/tests/study-activity.test.mjs')
        subprocess.run([root/'runtime/node/bin/node','--test','test-app/tests/study-activity.test.mjs'],check=True)
    subprocess.run(['tar','-czf',out/name,'-C',root,'.'],check=True)
    subprocess.run(['tar','-tzf',out/name],check=True,stdout=subprocess.DEVNULL)
sha=digest(out/name)
(out/(name+'.sha256')).write_text(sha+'  '+name+'\n')
(out/record).write_text(json.dumps(dict(manifest,file=name,sha256=sha),indent=2)+'\n')
print('Checked',name,sha)
