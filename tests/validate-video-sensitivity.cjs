// node tests/validate-video-sensitivity.cjs /tmp/rallytrace-benchmarks/flight
// Uses the SpinDOE data from tests/fetch-benchmarks.py. These are controlled
// perturbations to projected observations, not measurements of detector bias.
'use strict';
const assert=require('node:assert/strict');
const G=require('../dist/assets/video-geometry.js');
const P=require('../dist/assets/physics.js');
const {readFlights,heldErrors,summary,cal,imageCorners,width,height,pixel,silhouette}=require('./validate-video-spin.cjs');

// A separate static-ball recording. Neither measured trajectories nor their
// holdouts supply calibration data. Project with the benchmark's forward camera,
// independently of the inverse geometry used to estimate the offset.
function stationaryCalibration() {
  const placements=[[-1,-.4,-.05],[-.65,.55,.03],[.3,.05,.01],[.9,-.5,-.04],[1.15,.45,.05]];
  const refs=placements.map(([x,y,noise],t)=>{
    const p=[x,y,P.R],[u,v]=pixel(p);
    return {t,u,v,diameterKind:'area',diameterPx:silhouette(p)+.5+noise};
  });
  const result=G.diameterCalibration(cal,refs);
  if(!result.ok)throw Error('Static-ball diameter calibration failed.');
  return result;
}

function score(flights,camera,change) {
  const accepted=new Map();
  let estimated=0;
  for(const {id,input,held} of flights) {
    const [fit]=G.fitPhysicalGroups(camera,[input.map(change)]);
    if(!fit.ok)continue;
    estimated++;
    if(fit.accepted)accepted.set(id,heldErrors(fit,held,p=>G.project(camera,p)));
  }
  return {estimated,accepted};
}

function errors(flights,accepted) {
  const points=flights.flatMap(f=>accepted.get(f.id) || []);
  return {positionMm:summary(points.map(p=>1000*p.world)),reprojectionPx:summary(points.map(p=>p.image))};
}

function run(dir) {
  const {counts,flights}=readFlights(dir);
  const shifted=imageCorners.map(([u,v],i)=>[u,v+(i===3?3:0)]);
  const perturbed=G.calibrate(shifted,width,height);
  if(!perturbed.camera)throw Error('The shifted corner no longer yields a metric camera.');
  const same=o=>o;
  const plusHalf=o=>o.diameterPx?{...o,diameterPx:o.diameterPx+.5}:o;
  const removeDiameter=({diameterPx,diameterSigmaPx,diameterKind,...o})=>o;
  const diameterCalibration=stationaryCalibration();
  const reference=score(flights,cal,same);
  const cases={
    reference,
    diameterPlusHalfPx:score(flights,cal,plusHalf),
    diameterPlusHalfPxCalibrated:score(flights,{...cal,diameterCalibration},plusHalf),
    noDiameter:score(flights,cal,removeDiameter),
    // readFlights always measures the first exposure of every flight.
    firstDiameterOnly:score(flights,cal,(o,i)=>i===0?o:removeDiameter(o)),
    farCornerDown3Px:score(flights,perturbed,same)
  };
  // Some measured tracks cross the hypothetical regulation net. A shift in
  // inferred depth can make more of them pass the solver's collision test.
  // Include them in coverage, but never use this effect as a paired improvement.
  const clear=flights.filter(f=>!f.crossesNet);
  const coverage={},paired={};
  const heldCount=rows=>rows.reduce((n,f)=>n+f.held.length,0);
  function compare(before,after) {
    const a=cases[before].accepted,b=cases[after].accepted;
    const common=clear.filter(f=>a.has(f.id) && b.has(f.id));
    return {flights:common.length,heldOut:heldCount(common),[before]:errors(common,a),[after]:errors(common,b)};
  }
  for(const [name,{estimated,accepted}] of Object.entries(cases)) {
    const usable=clear.filter(f=>accepted.has(f.id));
    coverage[name]={estimated,accepted:accepted.size,acceptedWithoutNetCrossing:usable.length,
      ...errors(flights,accepted)};
    if(name==='reference')continue;
    const common=usable.filter(f=>reference.accepted.has(f.id));
    const diameters=common.flatMap(f=>f.input.filter(o=>o.diameterPx).map(o=>o.diameterPx));
    paired[name]={flights:common.length,heldOut:heldCount(common),referenceDiameterPx:summary(diameters),
      reference:errors(common,reference.accepted),perturbed:errors(common,accepted)};
  }
  return {
    method:'Same virtual camera and holdouts as validate-video-spin. Shift each measured diameter by +0.5 px at unchanged uncertainty, with and without correction from five independently projected stationary balls with up to 0.05 px extra noise. Separately keep only the first diameter, remove all diameters, or move corner 4 [1.37, 0.7625, 0] m down 3 px and recalibrate. Score accepted fits against held-out 3D positions and original pixels, reprojecting through the camera used by the fit.',
    calibration:{referenceFocalPx:cal.camera.focalPx,shiftedFocalPx:perturbed.camera.focalPx,
      shiftedCornerFitRmsPx:perturbed.camera.rmsPx,diameterCalibration},
    counts:{...counts,heldOut:heldCount(flights),withoutNetCrossing:clear.length,heldOutWithoutNetCrossing:heldCount(clear)},
    coverage,pairedWithoutNetCrossing:paired,
    directPairsWithoutNetCrossing:{
      calibration:compare('diameterPlusHalfPx','diameterPlusHalfPxCalibrated'),
      firstDiameter:compare('noDiameter','firstDiameterOnly')
    }
  };
}

if(require.main===module) {
  if(!process.argv[2])throw Error('Pass the directory containing the extracted SpinDOE CSVs.');
  const result=run(process.argv[2]);
  console.log(JSON.stringify(result,null,2));
  if(process.argv.includes('--check')) {
    const {coverage,directPairsWithoutNetCrossing:{calibration}}=result;
    assert.equal(coverage.noDiameter.accepted,0);
    assert.equal(coverage.firstDiameterOnly.accepted,0);
    assert.ok(coverage.noDiameter.estimated>0 && coverage.firstDiameterOnly.estimated>0);
    assert.ok(calibration.flights>=60 && calibration.heldOut>=300);
    const corrected=calibration.diameterPlusHalfPxCalibrated.positionMm;
    assert.ok(corrected.median<20 && corrected.p90<70);
    assert.ok(corrected.median<calibration.diameterPlusHalfPx.positionMm.median);
  }
}
