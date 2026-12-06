// Read in presentation order so a high-frame-rate GOP is decoded once.
(() => {
  'use strict';
  let loading=null;
  async function loadMedia() {
    if(window.RubberVideoMedia) return true;
    if(!loading) loading=new Promise(resolve=>{
      const script=document.createElement('script');
      script.src='assets/video-media.js';
      script.onload=()=>resolve(!!window.RubberVideoMedia);
      script.onerror=()=>{loading=null;resolve(false);};
      document.head.append(script);
    });
    return loading;
  }
  function open(blob) {
    const {Input,BlobSource,MP4,QTFF,WEBM,MATROSKA}=window.RubberVideoMedia;
    return new Input({source:new BlobSource(blob),formats:[MP4,QTFF,WEBM,MATROSKA]});
  }
  async function duration(blob,signal) {
    if(!await loadMedia() || signal.aborted) return null;
    const input=open(blob),dispose=()=>input.dispose();
    signal.addEventListener('abort',dispose,{once:true});
    try {return await input.computeDuration();}
    catch {return null;}
    finally {signal.removeEventListener('abort',dispose);if(!signal.aborted) dispose();}
  }
  async function read(blob, video, origin, start, stop, signal, inspect) {
    if(!blob || !window.VideoDecoder || !await loadMedia() || signal.aborted) return false;
    const {CanvasSink}=window.RubberVideoMedia;
    const input=open(blob);
    const dispose=()=>input.dispose();
    signal.addEventListener('abort',dispose,{once:true});
    let inspecting=false;
    try {
      const track=await input.getPrimaryVideoTrack();
      if(!track || !await track.canDecode() || signal.aborted) return false;
      if(await track.getDisplayWidth()!==video.videoWidth || await track.getDisplayHeight()!==video.videoHeight) return false;
      const first=await track.getFirstTimestamp();
      // Stream-copy edits can retain an earlier keyframe with negative PTS.
      // The video element starts at the edit, while the decoder needs that
      // earlier keyframe only as a dependency for the first visible picture.
      const visibleFirst=Math.max(0,first), offset=origin-visibleFirst;
      const sink=new CanvasSink(track,{poolSize:1});
      let yielded=false, lastYield=performance.now();
      for await(const frame of sink.canvases(Math.max(visibleFirst,start-offset-.00001), stop-offset+.00001)) {
        if(signal.aborted) return false;
        if(frame.timestamp+frame.duration<=visibleFirst) continue;
        // CanvasSink recycles this canvas for the next frame. Hold it until
        // the consumer has finished inference and any native-size measurement.
        inspecting=true;
        await inspect(frame.canvas,Math.max(visibleFirst,frame.timestamp)+offset);
        inspecting=false;
        if(signal.aborted) return false;
        yielded=true;
        if(performance.now()-lastYield>35) {
          await new Promise(resolve=>setTimeout(resolve,0));
          lastYield=performance.now();
        }
      }
      return yielded;
    } catch(error) {
      if(inspecting && !signal.aborted) throw error;
      return false; // Unsupported containers/codecs use the media element.
    }
    finally {signal.removeEventListener('abort',dispose);if(!signal.aborted) dispose();}
  }
  window.RubberVideoReader={read,duration};
})();
