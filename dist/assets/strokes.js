/* The cited coaching and equipment sources describe the strokes. The
   kinematics below are illustrative setups for this solver. */
(() => {
  'use strict';
  const driveStudy={label:'Huang 等 · 精英大学选手直线攻上旋的实球测量（表 1）',url:'https://isbweb.org/images/conferences/isb-congresses/2013/poster/ps1-12d.pdf'};
  const loop={label:'Butterfly · Larry Hodges 的弧圈教学',url:'https://butterflyonline.com/coaching-tips-of-the-week-looping-against-backspin-and-topspin/'};
  const smash={label:'Larry Hodges · 怎样扣杀放高球',url:'https://www.tabletenniscoaching.com/node/38'};
  const push={label:'Butterfly · Larry Hodges 的搓球落点教学',url:'https://butterflyonline.com/push-with-purpose-and-placement/'};
  const chop={label:'特殊奥林匹克运动 · 乒乓球教练手册',url:'https://special-olympics.be/wp-content/uploads/2022/08/specialolympics_tabletennis.pdf'};
  const andro={label:'andro · Blowfish 正胶技术说明',url:'https://www.andro.de/en/blowfish'};
  const raw={label:'中国香港乒乓总会 · 章别奖励计划手册，第 27 页',url:'https://hstta.hktta.org.hk/html/BadgeScheme/2025-01-09_BS_HandBook.pdf'};
  const medium={label:'Dr. Neubauer · Diamant 中颗粒技术说明',url:'https://www.drneubauer.com/shop.php?cat=2&cat_s=0&lang=en&prod=40'};
  const defensiveZones={label:'Munivrana 等 · 防守技术与离台距离分区',url:'https://pmc.ncbi.nlm.nih.gov/articles/PMC4633256/'};
  const long={label:'TIBHAR · Grass D.TecS 长胶技术说明',url:'https://tibhar.info/en/shop/grass-d-tecs/'};
  const anti={label:'Dr. Neubauer · A-B-S 2 SOFT 防弧技术说明',url:'https://www.drneubauer.com/shop.php?cat=1&cat_s=8&lang=&prod=138'};
  function create(rubberDefaults,bladeEI) {
    const material=type=>({...rubberDefaults(type),bladeEI:bladeEI.allround});
    const stroke=(name,note,source,values)=>({name,note,source,values});
    // Matched incoming conditions in mirrored lanes. Sample 01 is an inverted
    // rubber/blade measured in the equipment dataset, separate from Huang's study.
    const driveFeed={rubber:'inverted',sample:'01',bladeEI:bladeEI.offensive,
      incoming:3.8,spin:40,spinAxis:0,elevation:4,approach:0,height:.24,behind:.20,
      faceYaw:0,swingYaw:0,playerX:-1.97};
    return {
      loop:stroke('正手弧圈','迎上旋来球，向前上方摩擦。调低挥拍仰角，比较弧线和落点。',loop,{elevation:6}),
      counter:stroke('反手快拨','短颗粒迎击上旋来球。固定击球高度，比较主动快拨与缩短挥拍后的回球。',andro,{
        ...material('short'),face:85,swing:2.7,swingLift:33,faceYaw:-5,swingYaw:-8,
        incoming:6.8,spin:18,elevation:6,approach:-9,height:.23,behind:.12,lateral:.28,playerX:-1.84,playerY:.06}),
      forehandSpeedRef:stroke('正手直线攻上旋 · 实球速度参照','以 6 名精英大学选手的直线攻出球初速 17.91 ± 1.61 m/s 为演示目标。入球、反胶、站位与拍面由仿真设定。',driveStudy,{
        ...driveFeed,face:69,swing:11.2,swingLift:24,lateral:-.50,playerY:-.23}),
      backhandSpeedRef:stroke('反手直线攻上旋 · 实球速度参照','以同组反手直线攻的出球初速 13.55 ± 1.79 m/s 为演示目标。与正手使用相同来球、套胶和击球高度，左右线路对称。',driveStudy,{
        ...driveFeed,face:65,swing:8.8,swingLift:28,lateral:.50,playerY:.28}),
      highSmash:stroke('正手扣杀高球','等高吊来球落台反弹，在球降至台面上 96 cm 时向前下方扣杀，落点在对方后半台。击球时机参考教练资料，拍速和线路为训练设定。',smash,{
        rubber:'inverted',sample:'01',bladeEI:bladeEI.offensive,incoming:3,spin:38,elevation:-24,approach:0,
        height:.96,behind:.55,lateral:-.45,face:68,swing:9,swingLift:-12,faceYaw:4,swingYaw:5,playerX:-2.28,playerY:-.18}),
      chop:stroke('防守削球','来球带上旋并已下降，向前下方削回。改变挥拍仰角，观察下旋与过网高度。',chop,{
        face:104,swing:3,swingLift:-51,faceYaw:1,swingYaw:1,incoming:4.2,spin:23,elevation:-10,
        approach:4,height:.24,behind:.35,lateral:-.12}),
      block:stroke('长胶挡回','近台用轻短动作挡住上旋。减小来球转速，比较回球旋转和颗粒的估算形变。',long,{
        ...material('long'),face:82,swing:1.7,swingLift:15,faceYaw:-3,incoming:9,spin:37,
        elevation:9,approach:-12,height:.26,behind:.12,lateral:.27,playerX:-1.83,playerY:.04}),
      openLoop:stroke('拉下旋起板','对下降的下旋长球，更多向上提拉。与正手弧圈比较，观察触球后的上旋与弧高。',loop,{
        incoming:3.7,spin:31,spinAxis:180,elevation:-6,approach:4,height:.22,behind:.2,lateral:-.32,
        face:94,swing:6.5,swingLift:72,faceYaw:4,swingYaw:6,playerX:-2.05,playerY:-.58}),
      shortPush:stroke('台内摆短','迎接上升期的短下旋，用较开拍面轻送回网前。观察对面台上的第一跳和第二跳。',push,{
        incoming:3.8,spin:8,spinAxis:180,elevation:18,approach:-6,height:.20,behind:-.55,lateral:.16,
        face:114,swing:1.1,swingLift:-12,faceYaw:-5,swingYaw:-7,playerX:-1.53,playerY:.02}),
      flatHit:stroke('正手迎前快攻','碰到较高的不转球，向前迎击。与反手快拨比较回球速度和第一落点。',andro,{
        ...material('short'),incoming:3.5,spin:0,elevation:-4,approach:9,height:.36,behind:.05,lateral:-.25,
        face:89,swing:4.2,swingLift:20,faceYaw:6,swingYaw:10,playerX:-1.89,playerY:-.56}),
      rawPunch:stroke('反手弹击下旋','在台边迎击轻下旋，用短促的前上动作弹出。减小挥拍速度，比较两次回球的落点。',raw,{
        ...material('raw'),incoming:5.2,spin:10,spinAxis:180,elevation:13,approach:-8,height:.31,behind:-.08,lateral:.21,
        face:91,swing:3.9,swingLift:43,faceYaw:-8,swingYaw:-6,playerX:-1.73,playerY:.02}),
      rawBlock:stroke('借力挡侧上旋','轻挡带侧旋的上旋球，保留横向来球分量。与主动弹击比较回球转速和落点。',raw,{
        ...material('raw'),incoming:6.7,spin:14,spinAxis:34,elevation:12,approach:7,height:.24,behind:.01,lateral:.14,
        face:86,swing:1.2,swingLift:35,faceYaw:-6,swingYaw:-12,playerX:-1.84,playerY:-.04}),
      mediumLift:stroke('托挑下旋','用中颗粒在台边托起下旋，向前上方送出。比较拍面稍开或稍合时的过网高度。',medium,{
        ...material('medium'),sponge:1.8,incoming:3.1,spin:27,spinAxis:180,elevation:-4,approach:7,
        height:.21,behind:-.12,lateral:-.22,face:101,swing:4.6,swingLift:65,faceYaw:6,swingYaw:8,playerX:-1.74,playerY:-.49}),
      mediumAngle:stroke('斜线拦挡','用中颗粒拦挡侧上旋，拍面朝向斜线。切到俯视，比较改变朝向前后的横向落点。',medium,{
        ...material('medium'),incoming:7.4,spin:24,spinAxis:58,elevation:12,approach:-4,height:.27,behind:-.02,lateral:.32,
        face:87,swing:1.8,swingLift:35,faceYaw:-14,swingYaw:-11,playerX:-1.86,playerY:.11}),
      longOx:stroke('无海绵近台磕挡','用 OX 长胶在上升期向下轻磕对方弧圈。切换海绵厚度，观察第一落点和反弹。',long,{
        ...material('long'),sample:'06',sponge:0,incoming:8.2,spin:47,elevation:11,approach:2,
        height:.26,behind:.02,lateral:.29,face:84,swing:.6,swingLift:-66,faceYaw:-6,swingYaw:-5,playerX:-1.88,playerY:.09}),
      longChop:stroke('长胶削球 · 小幅退台','脚心在端线后 1.06 m，球心在端线后 0.73 m 下降时触拍。与远台反手长胶削球比较站位和接球时机。',long,{
        ...material('long'),incoming:5,spin:50,elevation:-12,approach:4,height:.25,behind:.73,lateral:-.16,
        face:101,swing:4,swingLift:-54,faceYaw:5,swingYaw:4,playerX:-2.43,playerY:-.33}),
      deepChop:stroke('远台反手长胶削球','脚心退到端线后 3.01 m，等深落点弧圈反弹到下降期，在端线后 2.70 m 向前下方斜削。距离、速度和旋转为本次训练设定。',defensiveZones,{
        ...material('long'),incoming:7.6,spin:65,elevation:-12,approach:0,height:.34,behind:2.70,lateral:.37,
        face:95,swing:3.6,swingLift:-38,faceYaw:-4,swingYaw:-5,playerX:-4.38,playerY:.20}),
      antiPassive:stroke('减力挡弧圈','近台轻挡较强上旋，保持很低的挥拍速度。与主动推送比较回球速度和旋转方向。',anti,{
        ...material('anti'),incoming:9.2,spin:43,elevation:13,approach:-7,height:.27,behind:-.02,lateral:.32,
        face:82,swing:.2,swingLift:-12,faceYaw:-5,swingYaw:-2,playerX:-1.84,playerY:.08}),
      antiPress:stroke('主动推送下旋','用防弧胶向前迎送下旋球。逐渐增加挥拍速度，观察球越网后的飞行距离。',anti,{
        ...material('anti'),incoming:3.5,spin:23,spinAxis:180,elevation:4,approach:3,height:.24,behind:-.15,lateral:.08,
        face:101,swing:3.5,swingLift:29,faceYaw:5,swingYaw:7,playerX:-1.73,playerY:-.16})
    };
  }
  if(typeof module!=='undefined' && module.exports) module.exports=create;
  if(typeof window!=='undefined') window.RubberStrokes=create;
})();
