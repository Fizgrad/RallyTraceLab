/* SI units; x runs toward the opponent, y across the table, z up from its top.
   Flight coefficients: https://arxiv.org/html/2606.28805v1, Tables I–III.
   Contact references and the limits of the material estimates are in the UI. */
(() => {
  'use strict';
  const R = 0.02, MASS = 0.0027, G = 9.80665, KAPPA = 1.5;
  const TABLE = { halfLength: 1.37, halfWidth: 0.7625, height: 0.76, net: 0.1525, netHalf: 0.915 };
  const tableBox=[[-TABLE.halfLength,-TABLE.halfWidth,-0.025],[TABLE.halfLength,TABLE.halfWidth,0]];
  const netBox=[[0,-TABLE.netHalf,0],[0,TABLE.netHalf,TABLE.net]];
  const STEP = 1 / 480;
  const SHOULDER_RATIO = 0.82;
  const fit = typeof window !== 'undefined' ? window.RubberContactData : require('./contact-data.js');
  const pips = typeof window !== 'undefined' ? window.RubberPipDeformation : require('./pip-deformation.js');
  const rad = d => d * Math.PI / 180;
  const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
  const plus = (a, b) => a.map((x, i) => x + b[i]);
  const minus = (a, b) => a.map((x, i) => x - b[i]);
  const scale = (a, k) => a.map(x => x * k);
  const dot = (a, b) => a[0]*b[0] + a[1]*b[1] + a[2]*b[2];
  const cross = (a, b) => [a[1]*b[2] - a[2]*b[1], a[2]*b[0] - a[0]*b[2], a[0]*b[1] - a[1]*b[0]];
  const length = a => Math.hypot(...a);
  const unit = a => scale(a, 1 / (length(a) || 1));
  const lerp = (a, b, t) => a + (b - a) * t;
  const direction = (elevation, yaw) => [Math.cos(rad(elevation))*Math.cos(rad(yaw)), Math.cos(rad(elevation))*Math.sin(rad(yaw)), Math.sin(rad(elevation))];

  const vec={plus,minus,scale,dot,cross,unit,length,clamp,lerp,rad,direction};
  const makeMotion=typeof window!=='undefined'?window.RubberStrokeMotion:require('./stroke-motion.js');
  const motionData=typeof window!=='undefined'?window.RubberStrokeMotionData:require('./stroke-motion-data.js');
  const captured=typeof window!=='undefined'?window.RubberRecordedMotion:require('./recorded-motion.js');
  const motion=makeMotion(vec,motionData,captured);

  // The impact dataset reports product and thickness, but no indentation tests.
  // These common nominal durometer readings anchor material sensitivity only.
  const nominalHardness = {spongeHard:40, sheetHard:50, pipHard:50};
  const materials = {
    inverted: { ...nominalHardness, name:'反胶', english:'INVERTED', sample:'01', inward:true, sponge:2.1, sheet:0.8, surface:'grip', pipLength:0.8, diameter:1.6, gap:0.75, top:'flat', texture:'smooth' },
    short:    { ...nominalHardness, name:'正胶', english:'SHORT PIPS', sample:'08', inward:false, sponge:2.0, sheet:0.7, surface:'grip', pipLength:0.9, diameter:1.9, gap:0.80, top:'flat', texture:'ribbed' },
    raw:      { ...nominalHardness, name:'生胶', english:'SOFT SHORT PIPS', sample:null, inward:false, sponge:1.8, sheet:0.7, surface:'grip', pipLength:1.1, diameter:1.7, gap:0.85, top:'round', texture:'smooth' },
    medium:   { ...nominalHardness, name:'中颗粒', english:'MEDIUM PIPS', sample:'07', inward:false, sponge:1.2, sheet:0.7, surface:'grip', pipLength:1.3, diameter:1.65, gap:0.9, top:'flat', texture:'ribbed' },
    long:     { ...nominalHardness, name:'长胶', english:'LONG PIPS', sample:'05', inward:false, sponge:1.2, sheet:0.6, surface:'low', pipLength:1.7, diameter:1.55, gap:1.00, top:'round', texture:'smooth' },
    anti:     { ...nominalHardness, name:'防弧胶', english:'ANTI-SPIN', sample:'10', inward:true, sponge:2.1, sheet:0.85, surface:'low', pipLength:0.8, diameter:1.6, gap:0.75, top:'flat', texture:'smooth' }
  };
  // Representative EI (N·m²) of a 15 mm wide center strip, not measurements
  // of the named blades. See Karasawa et al., doi:10.1299/transjsme.21-00145.
  const nominalEI = {defensive:2, allround:3, offensive:4.5};
  const references={
    '01':['inverted','andro Hexer Duro','Carbospeed',2.1,nominalEI.offensive],
    '02':['inverted','andro Power 3','Carbospeed',1.8,nominalEI.offensive],
    '03':['inverted','andro Hexer Duro','Defense Plus',2.1,nominalEI.defensive],
    '04':['inverted','andro Power 3','Defense Plus',1.8,nominalEI.defensive],
    '05':['long','Tibhar Grass D.TecS','Allplay Senso V1',1.2,nominalEI.allround],
    '06':['long','Tibhar Grass D.TecS','Allplay Senso V1',0,nominalEI.allround],
    '07':['medium','Dr. Neubauer Diamant','Allplay Senso V1',1.2,nominalEI.allround],
    '08':['short','andro Blowfish','Allplay Senso V1',2.0,nominalEI.allround],
    '09':['inverted','andro Hexer Duro','Allplay Senso V1',2.1,nominalEI.allround],
    '10':['anti','Dr. Neubauer A-B-S II soft','Allplay Senso V1',2.1,nominalEI.allround]
  };
  const materialKeys = ['sponge','spongeHard','sheet','sheetHard','surface','pipLength','diameter','gap','pipHard','top','texture'];
  function rubberDefaults(type) {
    return {rubber:type,sample:materials[type].sample,...Object.fromEntries(materialKeys.map(k=>[k,materials[type][k]])),
      ...(type==='long'?{pipDwell:1}:{})};
  }
  function referenceConfig(id) {
    const [type,,,sponge,bladeEI]=references[id];
    return {...rubberDefaults(type),sample:id,sponge,bladeEI,calibrated:false};
  }
  const defaults = {
    ...rubberDefaults('inverted'), face:75, faceYaw:5, faceBack:-10, faceFollow:8,
    swing:4.5, swingLift:52, swingYaw:6, bladeEI:nominalEI.offensive,
    incoming:6.5, elevation:4, approach:12, spin:27, spinAxis:0, axialTilt:0, height:0.27, lateral:-0.36,
    behind:0.12, playerX:-2, playerY:-0.60, playerHeight:175, reachForward:null, reachAcross:null, reachVertical:null,
    air:1.204, tableMu:0.25, tableE:0.912, calibrated:false, measuredE:0.70,
    measuredMu:0.85, measuredEt:0.60, pipDwell:1
  };
  // Imported shots carry one complete snapshot of the single-shot controls.
  // Ignore partial or invalid overrides and never keep a mutable UI reference.
  function videoEnvironment(value) {
    const {air,tableE,tableMu}=value||{};
    if(![air,tableE,tableMu].every(Number.isFinite) || air<.65 || air>1.4 ||
       tableE<.45 || tableE>.97 || tableMu<.02 || tableMu>.60) return null;
    return {air,tableE,tableMu};
  }
  const createStrokes=typeof window!=='undefined'?window.RubberStrokes:require('./strokes.js');
  const presets=createStrokes(rubberDefaults,nominalEI);
  function makePreset(key) {
    const source=presets[key].values,c={...defaults,...source,presetKey:key,motionKey:motion.keyForPreset(key)};
    // A stroke template may specify an absolute strike alongside its stance.
    // Attach that strike to this player so moving the stance moves the shot.
    if(source.reachForward==null && source.playerX!=null && source.behind!=null)
      c.reachForward=-TABLE.halfLength-source.behind-source.playerX;
    if(source.reachAcross==null && source.playerY!=null && source.lateral!=null)
      c.reachAcross=source.lateral-source.playerY;
    if(source.reachVertical==null && source.playerHeight!=null && source.height!=null)
      c.reachVertical=source.height-(source.playerHeight/100*SHOULDER_RATIO-TABLE.height);
    return c;
  }

  const dragRows = [
    [[0,0.3,0.7,0.95,1.5,2], [0.55,0.55,0.55,0.55,0.55,0.55]],
    [[0,0.4,0.75,1.1,1.3,2], [0.49,0.49,0.55,0.48,0.53,0.53]],
    [[0,0.4,0.62,0.95,1.3,2], [0.47,0.47,0.53,0.41,0.48,0.48]],
    [[0,0.4,0.5,0.84,1.2,2], [0.47,0.47,0.51,0.37,0.45,0.45]]
  ];
  const magnusRows = [
    [2,0,0.08,150,-1.852e-7,-1.296e-4,0.0983],
    [3.5,-1.1e-3,0.31,200,-1.667e-7,-3.333e-5,0.1],
    [7.5,-8e-4,0.37,350,-2e-7,1.7e-4,0.0587],
    [10.5,-6.58e-4,0.375,440,-2.604e-7,3.646e-4,-0.0225],
    [13.5,-5.6e-4,0.383,550,-3.571e-7,5.357e-4,-0.0893],
    [17,-4.48e-4,0.371,650,-1e-7,2.3e-4,-0.0375]
  ];
  const AERO_SPEED_LIMIT=30; // End of the drag extrapolation, in m/s.
  function dragAt(row, ratio) {
    const [xs,ys] = dragRows[row];
    let i = 1;
    while (i < xs.length-1 && ratio > xs[i]) i++;
    return lerp(ys[i-1],ys[i],clamp((ratio-xs[i-1])/(xs[i]-xs[i-1]),0,1));
  }
  function aeroCoefficients(speed, omega) {
    const ratio = R*omega / Math.max(speed,0.001);
    const u = clamp((speed-2.5)/5, 0, (AERO_SPEED_LIMIT-2.5)/5);
    const row = Math.min(2,Math.floor(u));
    const cd = lerp(dragAt(row,ratio),dragAt(row+1,ratio),u-row);
    let i=1;
    while (i<magnusRows.length-1 && speed>magnusRows[i][0]) i++;
    const a=magnusRows[i-1], b=magnusRows[i];
    const cmAt = line => Math.max(0, omega<=line[3] ? line[1]*omega+line[2] : (line[4]*omega+line[5])*omega+line[6]);
    const cm = lerp(cmAt(a),cmAt(b),clamp((speed-a[0])/(b[0]-a[0]),0,1));
    return [cd,cm];
  }
  const DRAG = 0.5*Math.PI*R*R/MASS, LIFT = 4*Math.PI*R**3/(3*MASS);
  function acceleration(v,w,rho) {
    const speed=length(v), [cd,cm]=aeroCoefficients(speed,length(w));
    const a=plus(scale(v,-rho*DRAG*cd*speed),scale(cross(w,v),rho*LIFT*cm));
    a[2]-=G;
    return a;
  }
  // Fourth-order Runge–Kutta, including position stages. Spin is held constant
  // over a free-flight segment, as in the empirical short-flight reference model.
  function advance(s,h,rho) {
    const a1=acceleration(s.v,s.w,rho), v2=plus(s.v,scale(a1,h/2));
    const a2=acceleration(v2,s.w,rho), v3=plus(s.v,scale(a2,h/2));
    const a3=acceleration(v3,s.w,rho), v4=plus(s.v,scale(a3,h));
    const a4=acceleration(v4,s.w,rho);
    return {p:s.p.map((p,i)=>p+h*(s.v[i]+2*v2[i]+2*v3[i]+v4[i])/6),
      v:s.v.map((v,i)=>v+h*(a1[i]+2*a2[i]+2*a3[i]+a4[i])/6), w:s.w, t:s.t+h};
  }

  const surfaces={low:0.55,grip:1,tacky:1.22};
  const shapes={flat:1,round:0.85,taper:0.73};
  const textures={smooth:1,ribbed:1.12,dotted:1.07};
  function bracket(axis,value) {
    let i=0;
    while(i<axis.length-2 && value>axis[i+1]) i++;
    return [i,clamp((value-axis[i])/(axis[i+1]-axis[i]),0,1)];
  }
  function measuredSample(id,normal,slip) {
    const a=fit.samples[id], [i,n]=bracket(fit.normal,normal),[j,t]=bracket(fit.slip,slip);
    const cols=fit.slip.length,k=i*cols+j;
    const interpolate=grid=>lerp(lerp(grid[k],grid[k+1],t),lerp(grid[k+cols],grid[k+cols+1],t),n);
    return {e:interpolate(a.e),et:(1+KAPPA)*interpolate(a.a)-1,mu:a.mu,twist:references[id][0]==='inverted' ? 0.805 : 1};
  }
  function mixResponse(a,b,f) {
    return Object.fromEntries(Object.keys(a).map(k=>[k,lerp(a[k],b[k],f)]));
  }
  function referenceWeights(c) {
    if(!c.sample) return [];
    if(c.rubber!=='long') return [{id:c.sample,weight:1}];
    // OX and the 1.2 mm specimen share the same rubber and blade.
    const fraction=clamp(c.sponge/references['05'][3],0,1);
    return [{id:'06',weight:1-fraction},{id:'05',weight:fraction}].filter(ref=>ref.weight>0);
  }
  function referenceCoverage(c,normalSpeed,slip) {
    const referenceSamples=referenceWeights(c);
    const outsideSamples=normalSpeed>CONTACT_EPS?referenceSamples.filter(({id})=>{
      const [minN,maxN,minS,maxS]=fit.samples[id].range;
      return normalSpeed<minN || normalSpeed>maxN || slip<minS || slip>maxS ||
        normalSpeed<fit.normal[0] || normalSpeed>fit.normal.at(-1) || slip>fit.slip.at(-1);
    }).map(ref=>ref.id):[];
    return {referenceSamples,outsideSamples};
  }
  function baseResponse(c,normal,slip) {
    const refs=referenceWeights(c);
    if(!refs.length) return {e:0.85-0.018*normal,et:0.19-0.01*slip,mu:0.57,twist:0.89,bladeEI:nominalEI.allround,sponge:1.8};
    const first=refs[0], ref=references[first.id];
    const a=measuredSample(first.id,normal,slip);
    const response=refs.length===1?a:mixResponse(a,measuredSample(refs[1].id,normal,slip),refs[1].weight);
    return {...response,sponge:refs.reduce((mm,{id,weight})=>mm+references[id][3]*weight,0),bladeEI:ref[4]};
  }
  function coefficientBasis(c) {
    if(c.calibrated) return {'model':'固定模型系数','manual':'手动固定系数'}[c.coefficientSource]||'固定系数（来源未记录）';
    const refs=referenceWeights(c),base=materials[c.rubber];
    if(refs.length!==1 || (c.rubber==='long' && c.pipDwell!==1)) return '材料估算';
    const ref=references[refs[0].id];
    const stock=materialKeys.every(k=>k==='sponge'||(k==='spongeHard' && c.sponge===0)||c[k]===base[k]);
    return stock && c.bladeEI===ref[4] && c.sponge===ref[3]?'实验基准':'材料估算';
  }
  // Gent's empirical small-strain modulus (MPa) for homogeneous rubber
  // specimens, measured on Shore A. doi:10.5254/1.3542351.
  function compoundModulus(shoreA) {
    return 0.0981*(56+7.62336*shoreA)/(0.137505*(254-2.54*shoreA));
  }
  // Spring load / indentation (N/mm) of the ASKER C probe at the reading,
  // used as a reference-matched sensitivity proxy for sponge compression.
  // https://www.asker.co.jp/en/products/durometer/analog/c/
  function spongeProbeStiffness(askerC) {
    return (0.539+0.0784*askerC)/(2.54*(1-askerC/100));
  }
  // Cantilever stiffness per unit area scales as E d^4 / (l^3 pitch^2).
  // The remaining sensitivity gains describe approximate assembly response.
  function materialResponse(c, normalSpeed, slipSpeed, inspect=false) {
    const b=materials[c.rubber], ref=baseResponse(c,normalSpeed,slipSpeed);
    function longPipResponse(response) {
      if(c.rubber!=='long' || normalSpeed<=0) return response;
      const beam=m=>({lengthMm:m.pipLength,diameterMm:m.diameter,pitchMm:m.diameter+m.gap,
        modulusPa:compoundModulus(m.pipHard)*1e6,sectionFactor:shapes[m.top],dwellMs:m.pipDwell??1});
      return pips.contactResponse(beam(c),beam(b),{normalSpeed,slipSpeed,radius:R,mass:MASS,kappa:KAPPA},
        response,c.calibrated,inspect);
    }
    if(c.calibrated) return longPipResponse({e:c.measuredE,mu:c.measuredMu,et:c.measuredEt,twist:ref.twist});
    const stiffness = compoundModulus(c.pipHard)/compoundModulus(b.pipHard) * (c.diameter/b.diameter)**4 *
      (b.pipLength/c.pipLength)**3 * ((b.diameter+b.gap)/(c.diameter+c.gap))**2 * shapes[c.top]/shapes[b.top];
    const bend=Math.tanh(Math.log(stiffness)/3);
    const grip=surfaces[c.surface]/surfaces[b.surface];
    const texture=textures[c.texture]/textures[b.texture];
    const sponge=(c.sponge-ref.sponge)/2.1;
    const hardness=c.sponge===0 ? 0 : Math.log(spongeProbeStiffness(c.spongeHard)/spongeProbeStiffness(b.spongeHard))*Math.min(c.sponge/0.6,1);
    const sheet=(c.sheet-b.sheet)/1.3, faceHard=Math.log(compoundModulus(c.sheetHard)/compoundModulus(b.sheetHard));
    // The EI exponent was fitted to perpendicular impacts. Here its ratio
    // modifies only the normal component of the selected assembly's fit.
    const bladeRatio=((c.bladeEI ?? ref.bladeEI)/ref.bladeEI)**(1/18);
    const exposed=b.inward ? 0.44 : 1;
    const tangentialBend=c.rubber==='long'?0:bend*exposed;
    return longPipResponse({
      e:clamp(ref.e*bladeRatio+0.07*sponge+0.045*hardness+0.075*bend*exposed+0.02*faceHard-0.018*sheet,0.1,0.98),
      mu:clamp(ref.mu*grip*(1+(texture-1)*exposed)*(1+0.16*tangentialBend-0.09*faceHard+0.04*sheet),0.05,1.65),
      et:clamp(ref.et+0.29*tangentialBend+0.06*sponge-0.055*hardness+0.24*(grip-1)+0.45*(texture-1)*exposed+0.08*sheet-0.07*faceHard,-0.99,0.98),
      twist:ref.twist
    });
  }
  function contactState(s,normal,surfaceVelocity) {
    const arm=scale(normal,-R), relative=minus(plus(s.v,cross(s.w,arm)),surfaceVelocity);
    const vn=dot(relative,normal), tangent=minus(relative,scale(normal,vn));
    return {arm,vn,tangent,slip:length(tangent)};
  }
  const CONTACT_EPS=1e-9; // m/s, suppress roundoff at exactly tangent contact.
  function collide(s,n,u,response) {
    const {arm,vn,tangent,slip}=contactState(s,n,u);
    if(vn>=-CONTACT_EPS) return s;
    const normalDelta=-(1+response.e)*vn;
    const tangentialDelta=Math.min((1+response.et)/(1+KAPPA)*slip,response.mu*normalDelta);
    const jt=slip>1e-10 ? scale(tangent,-tangentialDelta/slip) : [0,0,0];
    const spin=plus(s.w,scale(cross(arm,jt),KAPPA/(R*R)));
    // A twist impulse cannot exceed mu * Jn * R even if the contact
    // patch spans the entire radius. I = m R² / KAPPA for the thin shell.
    const maxTwist=KAPPA*response.mu*normalDelta/R;
    const deltaTwist=clamp((response.twist-1)*dot(spin,n),-maxTwist,maxTwist);
    return {...s,v:plus(s.v,plus(scale(n,normalDelta),jt)),w:plus(spin,scale(n,deltaTwist))};
  }
  // Referenced to the normal speed of the 30 cm drop test.
  const tableLossPerSpeed=0.02,tableTestSpeed=2.37;
  function tableRestitution(c,approach) {
    return clamp(c.tableE-tableLossPerSpeed*(approach-tableTestSpeed),0.3,0.98);
  }
  // Positive vertical normals above this tolerance hit the top or its upper rim.
  // In the sharp-edged table geometry, an upward normal at the top rim
  // is distinct from a purely vertical wall. Ignore numerical roundoff.
  const isPlayingSurface=normal=>normal[2]>1e-7;
  function tableRebound(s,normal,c) {
    const e=tableRestitution(c,-dot(s.v,normal));
    return collide(s,normal,[0,0,0],{e,mu:c.tableMu,et:0,twist:1});
  }
  const racketPose=motion.pose,strokeTiming=motion.timing;
  function clearRacketTable(pose,awayFromImpact) {
    // The unconstrained backswing can start below the table on an over-table
    // flick. Roll the handle sideways and shorten that downward excursion.
    // The blade normal and the centre/velocity at racket contact stay intact.
    const ease=x=>{x=clamp(x,0,1);return x*x*(3-2*x);};
    const {origin,normal}=pose;
    const weight=ease((TABLE.halfLength+.20-Math.abs(origin[0]))/.13)*ease((TABLE.halfWidth+.20-Math.abs(origin[1]))/.13);
    if(!weight||origin[2]>.24) return pose;
    const center=[...origin];center[2]+=weight*Math.max(0,.105-center[2])*ease(awayFromImpact/.055);
    const lateral=unit(cross([0,0,1],normal)),vertical=cross(normal,lateral);
    const verticalLimit=clamp((center[2]-.035)/(.20*Math.max(vertical[2],.01)),0,1);
    const z=lerp(dot(pose.up,vertical),Math.min(dot(pose.up,vertical),verticalLimit),weight);
    const sign=dot(pose.up,lateral)<0?-1:1;
    const up=plus(scale(vertical,z),scale(lateral,sign*Math.sqrt(Math.max(0,1-z*z))));
    return {...pose,origin:center,normal,up,right:cross(up,normal),roll:Math.atan2(dot(up,lateral),dot(up,vertical))*180/Math.PI};
  }
  const closest=(p,box)=>p.map((x,i)=>clamp(x,box[0][i],box[1][i]));
  function placementIssue(feet,contact) {
    if(Math.abs(feet[0])<=TABLE.halfLength && Math.abs(feet[1])<=TABLE.halfWidth) return 'stance';
    if(contact[2]-R<=-TABLE.height) return 'floor';
    // The ball may be outside either side or under the plane of the table.
    // Reject only penetration into the finite solid, including its edges.
    if(length(minus(contact,closest(contact,tableBox)))<R-1e-10) return 'table';
    if(length(minus(contact,closest(contact,netBox)))<R-1e-10) return 'net';
    return null;
  }
  // Signed longitudinal distance from the player’s end line, positive behind it.
  const endLineDistance=(point,side=-1)=>side*point[0]-TABLE.halfLength;
  function playerGeometry(c) {
    const feet=[c.playerX??defaults.playerX,c.playerY??defaults.playerY,-TABLE.height];
    const stature=(c.playerHeight??defaults.playerHeight)/100;
    // Standing shoulder and arm proportions are diagram assumptions. The
    // shoulder reference lies directly above the stance midpoint on the floor.
    const shoulderHeight=stature*SHOULDER_RATIO, armLength=stature*.44;
    const shoulder=[feet[0],feet[1],shoulderHeight-TABLE.height];
    const base=[defaults.playerX,defaults.playerY,defaults.playerHeight/100*SHOULDER_RATIO-TABLE.height];
    const legacy=[-TABLE.halfLength-(c.behind??defaults.behind),c.lateral??defaults.lateral,c.height??defaults.height];
    const override=[c.reachForward,c.reachAcross,c.reachVertical];
    const [reachForward,reachAcross,reachVertical]=override.map((r,i)=>r??(legacy[i]-base[i]));
    // Apply displacement directly to older absolute-coordinate settings so a
    // legacy replay at the default stance retains its exact contact position.
    const contact=override.map((r,i)=>r==null?legacy[i]+(shoulder[i]-base[i]):shoulder[i]+r);
    return {feet,stature,armLength,shoulderHeight,shoulder,reachForward,reachAcross,reachVertical,contact,
      outsideReach:length(minus(contact,shoulder))>armLength+.15, placementIssue:placementIssue(feet,contact)};
  }
  function initialStates(c) {
    const yaw=rad(c.approach), axis=rad(c.spinAxis);
    const n=direction(c.face-90,c.faceYaw), u=scale(direction(c.swingLift,c.swingYaw),c.swing);
    const travel=direction(c.elevation,180-c.approach);
    const topAxis=[-Math.sin(yaw),-Math.cos(yaw),0];
    const transverse=plus(scale(topAxis,Math.cos(axis)),scale(cross(travel,topAxis),Math.sin(axis)));
    const tilt=rad(c.axialTilt);
    const w=scale(plus(scale(transverse,Math.cos(tilt)),scale(travel,Math.sin(tilt))),2*Math.PI*c.spin);
    const player=playerGeometry(c),before={p:player.contact,v:scale(travel,c.incoming),w,t:0};
    const surface=contactState(before,n,u);
    const hit=!player.placementIssue && surface.vn < -CONTACT_EPS;
    const normalSpeed=hit?-surface.vn:0;
    const {pipDeformation=null,...response}=materialResponse(c,normalSpeed,surface.slip,true);
    if(pipDeformation) pipDeformation.shearDirection=pipDeformation.peakTangentialForceN>0?unit(surface.tangent):null;
    const {referenceSamples,outsideSamples}=referenceCoverage(c,normalSpeed,surface.slip);
    const beyondSample=outsideSamples.length>0;
    return {motionKey:c.motionKey,presetKey:c.presetKey,player,before,after:hit?collide(before,n,u,response):before,normal:n,racketVelocity:u,contactPoint:minus(before.p,scale(n,R)),
      face:c.face,faceYaw:c.faceYaw,faceBack:c.faceBack??defaults.faceBack,faceFollow:c.faceFollow??defaults.faceFollow,
      response,pipDeformation,normalSpeed,slip:surface.slip,referenceSamples,outsideSamples,beyondSample,hit};
  }
  // Sweep the ball, including the rounded Minkowski boundary at net tapes and
  // table edges. Distance is convex along a chord. Conservative advancement
  // finds a thin obstacle even if both step endpoints lie beyond its surface.
  function sweepBox(a,b,box) {
    const d=minus(b,a), travel=length(d);
    if(travel<1e-11) return null;
    for(let i=0;i<3;i++) if(Math.max(a[i],b[i])<box[0][i]-R || Math.min(a[i],b[i])>box[1][i]+R) return null;
    let f=0;
    for(let j=0;j<26 && f<=1;j++) {
      const p=plus(a,scale(d,f)), offset=minus(p,closest(p,box)), distance=length(offset);
      const n=unit(offset), closing=-dot(n,d);
      if(closing<=1e-11) return null;
      if(distance<=R+1e-8) return {fraction:f,normal:n};
      f+=(distance-R)/closing;
    }
    return null;
  }
  function nextEvent(a,b) {
    const hits=[];
    const table=sweepBox(a.p,b.p,tableBox), net=sweepBox(a.p,b.p,netBox);
    if(table) hits.push({...table,kind:'table'});
    if(net) hits.push({...net,kind:'net'});
    const floor=-TABLE.height+R;
    if(a.p[2]>floor && b.p[2]<=floor) hits.push({fraction:(a.p[2]-floor)/(a.p[2]-b.p[2]),kind:'floor',normal:[0,0,1]});
    return hits.sort((l,r)=>l.fraction-r.fraction)[0];
  }
  // The sweep uses a straight chord. Refine its contact on the RK flight so
  // that the incoming and outgoing states share one surface point and time.
  function impactState(start,step,event,air) {
    let dt=step*event.fraction;
    const box=event.kind==='net'?netBox:tableBox;
    for(let i=0;i<5;i++) {
      const state=advance(start,dt,air);
      const offset=event.kind==='floor'?[0,0,state.p[2]+TABLE.height]:minus(state.p,closest(state.p,box));
      const distance=length(offset),normal=distance>0?scale(offset,1/distance):event.normal;
      const gap=distance-R,rate=dot(state.v,normal);
      if(Math.abs(gap)<1e-10 || Math.abs(rate)<1e-8 || i===4) return {state,normal};
      dt=clamp(dt-gap/rate,Math.min(0,step),Math.max(0,step));
    }
  }
  const sample=s=>({p:s.p,t:s.t,v:s.v,w:s.w});
  function beforeTableBounce(after,n,c) {
    const outgoing=dot(after.v,n);
    if(outgoing<=0) return null;
    // Solve e(u)u = v_out,n on both clamped branches and the quadratic
    // interior. At extreme speeds the smallest consistent approach is used.
    const a=c.tableE+tableLossPerSpeed*tableTestSpeed;
    const roots=[outgoing/.98,outgoing/.3],det=a*a-4*tableLossPerSpeed*outgoing;
    if(det>=0) roots.push(2*outgoing/(a+Math.sqrt(det)),(a+Math.sqrt(det))/(2*tableLossPerSpeed));
    const approach=Math.min(...roots.filter(u=>Math.abs(u*tableRestitution(c,u)-outgoing)<1e-8));
    if(!Number.isFinite(approach)) return null;
    const normalDelta=outgoing+approach,contact=contactState(after,n,[0,0,0]);
    // Sliding retains the direction of the residual slip, so the inverse
    // friction impulse is determined. For a sticking exit use the compatible
    // zero-shear (already rolling) branch of the otherwise non-unique inverse.
    const undoShear=contact.slip>1e-8?scale(contact.tangent,c.tableMu*normalDelta/contact.slip):[0,0,0];
    const v=plus(minus(after.v,scale(n,normalDelta)),undoShear);
    const w=plus(after.w,scale(cross(contact.arm,undoShear),KAPPA/(R*R)));
    return {...after,v,w};
  }
  // Reversing drag increases speed and may reach a finite-time singularity.
  // End the inferred flight at the coefficient boundary. Truncate time, not
  // velocity, so a forward step still reproduces the later observation.
  function rewindFlight(s,dt,air) {
    let b=advance(s,-dt,air);
    const atLimit=length(b.v)>AERO_SPEED_LIMIT;
    if(atLimit) {
      let low=0,high=dt;
      for(let i=0;i<25;i++) {
        const mid=(low+high)/2;
        if(length(advance(s,-mid,air).v)<=AERO_SPEED_LIMIT) low=mid;
        else high=mid;
      }
      dt=low;b=advance(s,-dt,air);
    }
    const event=nextEvent(s,b);
    if(event) return {...impactState(s,-dt,event,air),kind:event.kind};
    return {state:b,kind:atLimit?'aeroLimit':null};
  }
  // Sensitivity examples at a rolling exit: the tangential impulse may point
  // either way within the Coulomb disc. Preserve the measured centre velocity
  // and project spin to rolling only within the displayed 0.10 m/s slip band.
  function rollingAlternatives(after,n,c,step=STEP) {
    if(!Number.isFinite(step) || step<=0) throw RangeError('The integration step must be finite and positive.');
    const contact=contactState(after,n,[0,0,0]);
    if(contact.slip>.10 || dot(after.v,n)<=0 || c.tableMu<=0) return [];
    const rolling={...after,w:plus(after.w,scale(cross(n,contact.tangent),1/R))};
    const incident=beforeTableBounce(rolling,n,c);
    if(!incident) return [];
    const along=minus(after.v,scale(n,dot(after.v,n)));
    const tangent=length(along)>1e-7?unit(along):unit(cross(n,[0,1,0]));
    const limit=c.tableMu*(dot(after.v,n)-dot(incident.v,n));
    const histories=[-1,1].map(sign=>{
      const delta=scale(tangent,sign*limit);
      let s={...incident,v:plus(incident.v,delta),w:plus(incident.w,scale(cross(contact.arm,delta),KAPPA/(R*R)))};
      if(length(s.v)>AERO_SPEED_LIMIT) return [];
      const points=[sample(s)],until=after.t-.15;
      while(s.t-until>1e-9) {
        const next=rewindFlight(s,Math.min(step,STEP,s.t-until),c.air);
        s=next.state;points.push(sample(s));
        if(next.kind) break;
      }
      return points.reverse();
    });
    return histories.every(points=>points.length>1)?histories:[];
  }
  function incomingPath(start,c,step) {
    const points=[sample(start)];
    let s=start,bounce=null,dt=step,boundary='preview';
    // A high lob can spend almost two seconds aloft, with its rising branch
    // behind the far end line. The preview boundary never implies a racket hit.
    const highLob=c.motionKey==='smash',lookback=highLob?2:1.25;
    const farBoundary=TABLE.halfLength+(highLob?2:.35);
    while(s.t> -lookback+1e-10 && s.p[0]<farBoundary) {
      if(length(s.v)>=AERO_SPEED_LIMIT){boundary='aeroLimit';break;}
      const {state:after,normal,kind}=rewindFlight(s,Math.min(dt,STEP,lookback+s.t),c.air);
      points.push(sample(after));
      if(!kind){s=after;dt=step;continue;}
      // The flat-top restitution and friction measurements do not identify
      // the approach to a rim, where both the edge shape and friction matter.
      if(kind==='table' && isPlayingSurface(normal) &&
        (Math.abs(after.p[0])>TABLE.halfLength+1e-9 || Math.abs(after.p[1])>TABLE.halfWidth+1e-9)) {
        boundary='tableRim';break;
      }
      if(bounce || kind!=='table' || !isPlayingSurface(normal) || after.p[0]>=0) {boundary=kind;break;}
      const before=beforeTableBounce(after,normal,c);
      if(!before) break;
      if(length(before.v)>AERO_SPEED_LIMIT){boundary='aeroLimit';break;}
      bounce={kind:'table',t:after.t,p:after.p,normal,before:sample(before),after:sample(after),
        alternatives:rollingAlternatives(after,normal,c,step)};
      points.push(bounce.before);s=before;
      const az=dot(acceleration(s.v,s.w,c.air),normal);
      dt=az<0?Math.min(step,dot(s.v,normal)/az):step;
    }
    return {incoming:points.reverse(),incomingBounce:bounce,incomingBoundary:boundary};
  }
  function simulate(c, step=STEP) {
    if(!Number.isFinite(step) || step<=0) throw RangeError('The integration step must be finite and positive.');
    const hit=initialStates(c), invalid=!!hit.player.placementIssue;
    // Edited racket and material parameters keep the reconstructed intake. An
    // independently changed contact state must get its own calculated history.
    const recorded=c.videoIncoming,last=recorded?.incoming?.at(-1);
    const sameIntake=last?.t===0 && ['p','v','w'].every(key=>length(minus(last[key],hit.before[key]))<1e-7);
    const history=invalid?{incoming:[sample(hit.before)],incomingBounce:null,incomingBoundary:'invalid'}:
      sameIntake?recorded:incomingPath(hit.before,c,step);
    const points=[sample(hit.after)], events=[];
    let s=hit.after, clearance=null, peak=s.p[2], landing=null, status=hit.hit?'unfinished':invalid?'invalidPlacement':'miss';
    let endReason=hit.hit?'timeLimit':status,dt=step;
    while(!invalid && s.t<10) {
      let b=advance(s,dt,c.air);
      const event=nextEvent(s,b);
      if(event) {
        const impact=impactState(s,dt,event,c.air);
        b=impact.state;event.normal=impact.normal;
      }
      dt=step;
      if(hit.hit && !landing && s.p[0]<0 && b.p[0]>=0) {
        const f=-s.p[0]/(b.p[0]-s.p[0]);
        if(Math.abs(lerp(s.p[1],b.p[1],f))<=TABLE.netHalf) clearance=lerp(s.p[2],b.p[2],f)-TABLE.net-R;
      }
      points.push(sample(b));
      if(!landing) peak=Math.max(peak,b.p[2]);
      if(!event) {s=b; continue;}
      const item={kind:event.kind,p:b.p,t:b.t,normal:event.normal,before:sample(b),after:null};
      events.push(item);
      if(event.kind==='net') {
        endReason='net';
        if(hit.hit && !landing) {status='net'; clearance=b.p[2]-R-TABLE.net;}
        break;
      }
      if(event.kind==='floor') { endReason='floor'; if(!landing && hit.hit) {landing=item;status='out';} break; }
      if(!landing && hit.hit) {
        landing=item;
        status=!isPlayingSurface(event.normal)?'edgeSide':b.p[0]<0?'own':'in';
      }
      if(!isPlayingSurface(event.normal)) {endReason='tableSide';break;}
      s=tableRebound(b,event.normal,c);
      item.after=sample(s);points.push(item.after);
      // Approaching sustained table contact: stop if the next normal excursion
      // is below 0.1 mm. A rolling/sliding ball can still have horizontal speed.
      const upward=dot(s.v,event.normal), accelerationN=dot(acceleration(s.v,s.w,c.air),event.normal);
      if(event.normal[2]>0.99 && accelerationN<0 && upward*upward < -2*accelerationN*0.0001) {
        endReason='supported';break;
      }
      // On a short hop, a coarse chord can span the entire arc and point
      // inward from its initial surface point. Resolve the departing half first.
      if(upward>0 && accelerationN<0) dt=Math.min(step,upward/-accelerationN);
    }
    return {hit,...history,points,events,clearance,landing,status,endReason,peak,duration:points.at(-1).t,
      speed:length(hit.after.v),spin:length(hit.after.w)/(2*Math.PI),angle:Math.atan2(hit.after.v[2],Math.hypot(hit.after.v[0],hit.after.v[1]))*180/Math.PI};
  }
  function atTime(points,t) {
    if(t<=points[0].t) return points[0];
    if(t>=points.at(-1).t) return points.at(-1);
    let lo=0,hi=points.length-1;
    while(hi-lo>1) {const m=(lo+hi)>>1; if(points[m].t<=t) lo=m; else hi=m;}
    const a=points[lo], b=points[hi], f=(t-a.t)/(b.t-a.t || 1);
    return {...a,p:a.p.map((v,i)=>lerp(v,b.p[i],f)),v:a.v.map((v,i)=>lerp(v,b.v[i],f)),t};
  }
  const api={R,MASS,G,KAPPA,TABLE,tableBox,netBox,STEP,acceleration,materials,defaults,videoEnvironment,presets,references,referenceConfig,makePreset,rubberDefaults,materialKeys,materialResponse,referenceWeights,referenceCoverage,coefficientBasis,
    simulate,atTime,advance,aeroCoefficients,initialStates,playerGeometry,endLineDistance,racketPose,strokeTiming,clearRacketTable,contactState,collide,tableRebound,tableLossPerSpeed,tableTestSpeed,isPlayingSurface,beforeTableBounce,rollingAlternatives,sweepBox,nextEvent,impactState,
    vec};
  api.RACKET_HANDLE=[[-.015,-.071],[.012,-.072],[.016,-.114],[.021,-.192],[.015,-.200],[-.019,-.198],[-.021,-.189],[-.014,-.108]];
  if(typeof module!=='undefined' && module.exports) module.exports=api;
  if(typeof window!=='undefined') window.RubberPhysics=api;
})();
