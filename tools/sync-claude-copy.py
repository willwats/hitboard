# Builds the claude.ai copy from the phone version (index.html), so the two never drift apart again.
# Keeps the claude.ai copy's own first line and search description, drops what only an installed phone app uses
# (manifest, icons, service worker).
import sys,re
src,pub,out=sys.argv[1],sys.argv[2],sys.argv[3]
s=open(src).read();p=open(pub).read()
first=p.split('\n',1)[0]
assert first.startswith('<!doctype html><html><head>'),'unexpected first line'
meta=re.search(r'<meta name="claude:search"[^\n]*\n',p).group(0)
for l in ['<link rel="manifest" href="manifest.webmanifest">\n','<link rel="icon" href="icon-192.png">\n','<link rel="apple-touch-icon" href="icon-180.png">\n']:
  assert s.count(l)==1,l;s=s.replace(l,'')
t='<title>Hitboard</title>\n';assert s.count(t)==1;s=s.replace(t,t+meta)
sw=re.search(r"<script>if\('serviceWorker' in navigator[\s\S]*?</script>\n",s);assert sw;s=s.replace(sw.group(0),'')
open(out,'w').write(first+'\n'+s)
print('claude.ai copy built from',src)
