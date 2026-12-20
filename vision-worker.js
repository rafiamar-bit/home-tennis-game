// vision-worker.js
// Classic worker: the local MediaPipe WASM loader uses importScripts.
// The page owns the queue, so at most one transferable frame is in flight.
let pose,hand,lastHand=-Infinity,previous=null,cost=0;
async function load({variant,gpu}){
  const vision=await import('./vendor/vision.js');
  const asset=name=>new URL('./vendor/'+name,self.location.href).href;
  const fs={wasmLoaderPath:asset('vision_wasm_internal.js'),wasmBinaryPath:asset('vision_wasm_internal.wasm')};
  const create=async(Type,file,opts)=>{
    for(const delegate of gpu?['GPU','CPU']:['CPU']){
      try{
        return await Type.createFromOptions(fs,{baseOptions:{modelAssetPath:asset(file),delegate},runningMode:'VIDEO',...opts});
      }catch(e){if(delegate==='CPU')throw e;}
    }
  };
  pose=await create(vision.PoseLandmarker,'pose_landmarker_'+variant+'.task',
    {numPoses:1,minPoseDetectionConfidence:.5,minTrackingConfidence:.5});
  self.postMessage({kind:'ready'});
  try{
    hand=await create(vision.HandLandmarker,'hand_landmarker.task',
      {numHands:2,minHandDetectionConfidence:.43,minTrackingConfidence:.43});
    self.postMessage({kind:'hands'});
  }catch{self.postMessage({kind:'poseOnly'});}
}
function landmarks(r){return {landmarks:r.landmarks,worldLandmarks:r.worldLandmarks};}
self.onmessage=async({data:m})=>{
  try{
    if(m.kind==='init'){await load(m);return;}
    const {frame,start,id}=m;
    const tic=performance.now();
    const body=landmarks(pose.detectForVideo(frame,start));
    let hands=null;
    if(body.landmarks?.length&&hand){
      // Prioritise elbow and wrist cadence when a device is thermally limited.
      if(start-lastHand>=(cost>74?420:cost>32?96:cost>21?42:0)){
        try{previous=landmarks(hand.detectForVideo(frame,start));lastHand=start;}
        catch{hand.close();hand=null;previous=null;}
      }
      if(start-lastHand<52)hands=previous;
    }else previous=null;
    cost=cost*.8+(performance.now()-tic)*.2;
    self.postMessage({kind:'frame',id,body,hands,frame,cost},[frame]);
  }catch(e){
    m.frame?.close();self.postMessage({kind:'error',message:String(e.message||e)});
  }
};
