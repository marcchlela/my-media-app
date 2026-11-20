const fs = require('node:fs');
const { execFileSync } = require('node:child_process');

module.exports = async function createPreviewVideo(page, target) {
  try {
    execFileSync(process.env.FFMPEG_PATH || 'ffmpeg', [
      '-v','error','-f','lavfi','-i','testsrc2=size=320x180:rate=12',
      '-t','12','-c:v','libvpx-vp9','-threads','2','-g','12','-b:v','100k','-y',target,
    ], { timeout:30000,windowsHide:true,stdio:'pipe' });
    return fs.readFileSync(target);
  } catch {
    const bytes=await page.evaluate(async () => {
      const canvas=document.createElement('canvas');
      canvas.width=320;canvas.height=180;
      canvas.style.cssText='position:fixed;inset:0;z-index:99999';document.body.append(canvas);
      const ctx=canvas.getContext('2d');
      const stream=canvas.captureStream(12);
      const recorder=new MediaRecorder(stream,{mimeType:'video/webm;codecs=vp8'});
      const chunks=[];recorder.ondataavailable=(event)=>chunks.push(event.data);
      const done=new Promise((resolve)=>{recorder.onstop=resolve;});
      recorder.start();
      for(let frame=0;frame<48;frame+=1){
        ctx.fillStyle=`hsl(${frame*8},30%,30%)`;ctx.fillRect(0,0,320,180);
        stream.getVideoTracks()[0].requestFrame?.();
        await new Promise((resolve)=>setTimeout(resolve,80));
      }
      recorder.stop();await done;stream.getTracks().forEach((track)=>track.stop());canvas.remove();
      return [...new Uint8Array(await new Blob(chunks).arrayBuffer())];
    });
    const video=Buffer.from(bytes);
    if(video.length<1000) throw new Error('No test video frames were recorded. Set FFMPEG_PATH to generate a deterministic fixture.');
    fs.writeFileSync(target,video);return video;
  }
};

module.exports.fulfill = async function fulfillVideo(route, video) {
  const match=/^bytes=(\d+)-(\d*)$/.exec(route.request().headers().range || '');
  const headers={'Accept-Ranges':'bytes'};
  if(match){
    const start=Number(match[1]),end=Math.min(Number(match[2])||video.length-1,video.length-1);
    if(start>=video.length){await route.fulfill({status:416,headers:{'Content-Range':`bytes */${video.length}`}});return;}
    headers['Content-Range']=`bytes ${start}-${end}/${video.length}`;
    await route.fulfill({status:206,contentType:'video/webm',headers,body:video.subarray(start,end+1)});
  }else await route.fulfill({status:200,contentType:'video/webm',headers,body:video});
};
