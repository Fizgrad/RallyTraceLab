// English terms used by the single-shot solver, control panels, and comparison export.
(() => {
  'use strict';
  const i18n = window.RubberI18n;
  const t = text => i18n.t(text);
  i18n.add({
    '视频来球 · 实验回球':'Video incoming ball · simulated return','视频来球 · 自定义击球条件':'Video incoming ball · custom stroke',
    '视频来球':'Video incoming ball','视频中的实验击球时刻':'Experimental contact time in the video',
    '接这记来球的技术':'Stroke for this incoming ball',
    '实验击球时刻':'Experimental contact time','旋转采用回放候选':'Spin uses the playback hypothesis',
    '已绕台面竖直轴转向近方接球':'Rotated 180° about the vertical axis for the near-side receiver',
    '已移至邻近可挥拍位置':'Adjusted contact time for tabletop clearance',
    '来球已手动调整':'Incoming conditions edited','落台前段为估计':'Estimated flight before the bounce',
    '橙线取自视频拟合。选定时刻设为实验触拍零点，回球按当前拍面、挥速与器材重新计算。':'The orange path is the fitted incoming flight. The chosen instant is time zero for the experimental strike. The face angle, swing and equipment determine the simulated return.',
    '返回视频重建':'Back to video reconstruction','来球 · 对方落台':'Incoming · far-side bounce',
    '视频击球时间':'Video contact time','来球数据来源':'Incoming ball source',
    '正手扣杀高球':'Forehand smash against a lob','Larry Hodges · 怎样扣杀放高球':'Larry Hodges · Smashing lobs',
    '等高吊来球落台反弹，在球降至台面上 96 cm 时向前下方扣杀，落点在对方后半台。击球时机参考教练资料，拍速和线路为训练设定。':'Let the lob bounce and smash forward and down as it descends to 96 cm above the tabletop. The return lands deep. The timing follows coaching guidance. Racket speed and placement are drill settings.',
    '正手直线攻上旋 · 实球速度参照':'Down-the-line forehand drive · measured speed reference',
    '反手直线攻上旋 · 实球速度参照':'Down-the-line backhand drive · measured speed reference',
    'Huang 等 · 精英大学选手直线攻上旋的实球测量（表 1）':'Huang et al. · Elite collegiate drives against topspin, Table 1',
    '以 6 名精英大学选手的直线攻出球初速 17.91 ± 1.61 m/s 为演示目标。入球、反胶、站位与拍面由仿真设定。':'Targets a down-the-line outgoing speed of 17.91 ± 1.61 m/s measured in six elite collegiate players. Incoming ball, inverted rubber, stance and face angle are simulation settings.',
    '以同组反手直线攻的出球初速 13.55 ± 1.79 m/s 为演示目标。与正手使用相同来球、套胶和击球高度，左右线路对称。':'Targets the same group’s down-the-line backhand outgoing speed of 13.55 ± 1.79 m/s. Both presets share the same incoming conditions, rubber and contact height, with mirrored lanes.',
    '海绵厚度':'Sponge thickness','海绵硬度':'Sponge hardness',
    '面胶厚度':'Topsheet thickness','面胶胶料硬度':'Topsheet hardness',
    '颗粒长度':'Pip length','颗粒直径':'Pip diameter','颗粒净间距':'Gap between pips','颗粒胶料硬度':'Pip hardness',
    '较软':'Softer','较硬':'Harder','易弯曲':'More flexible','难弯曲':'Stiffer',
    '触球拍面角':'Face angle at contact','挥拍速度':'Swing speed','引拍拍面偏角':'Face angle offset on backswing','随挥拍面偏角':'Face angle offset on follow-through',
    '前倾':'Closed','后仰':'Open','更前倾':'More closed','更后仰':'More open',
    '假定触球时长':'Assumed contact time','挥拍仰角':'Swing elevation','底板抗弯刚度 EI':'Blade flexural rigidity EI',
    '向下':'Down','向上':'Up','拍面水平朝向':'Face azimuth','挥拍水平朝向':'Swing azimuth',
    '站位 X':'Stance X','站位 Y':'Stance Y','击球人身高':'Player height','远台':'Away from table','球网':'Net',
    '触球点向前偏移':'Forward reach','触球点横向偏移':'Lateral reach','触球点相对肩高':'Contact height relative to shoulder',
    '击球点高度':'Contact height','台面下':'Below tabletop','台面上':'Above tabletop',
    '来球速度':'Incoming speed','来球仰角':'Incoming elevation','下降':'Falling','上升':'Rising','来球水平角':'Incoming azimuth','来球转速':'Incoming spin rate',
    '旋转轴方位角':'Spin axis azimuth','轴向倾角':'Axial tilt','法向恢复系数':'Normal coefficient of restitution',
    '摩擦系数':'Coefficient of friction','切向恢复系数':'Tangential coefficient of restitution','空气密度':'Air density',
    '球台法向恢复系数':'Table normal restitution','球台动摩擦系数':'Table kinetic friction coefficient',
    '胶面特性':'Surface grip','低摩擦':'Low friction','涩性':'Grippy','黏性':'Tacky',
    '颗粒顶部形状':'Pip tip shape','平顶':'Flat','圆顶':'Rounded','锥台':'Truncated cone',
    '颗粒表面':'Pip texture','光面':'Smooth','条纹':'Ribbed','点纹':'Dotted',
    '对方台内':'On opponent’s side','己方落台':'On own side','触网':'Hit net','出界':'Out','触及台侧':'Hit table side','未形成击球':'No racket contact','尚未落地':'Still in flight','位置冲突':'Invalid position',
    '脚心在球台占地内，请移至端线后或台侧。':'The stance is inside the table footprint. Move behind the end line or beside the table.',
    '击球点与地面重叠，请提高触球点。':'The contact point intersects the floor. Raise the contact height.',
    '击球点与台板重叠，请调整站位或伸拍位置。':'The contact point intersects the tabletop. Adjust the stance or reach.',
    '击球点与球网重叠，请移动击球点。':'The contact point intersects the net. Move it clear.',
    '胶皮类型':'Rubber type','反胶':'Inverted','正胶':'Short pips','生胶':'Soft short pips','中颗粒':'Medium pips','长胶':'Long pips','防弧胶':'Anti-spin',
    '颗粒向内':'Pips in','颗粒向外':'Pips out','参照 1':'Reference 1','参照 2':'Reference 2',
    '包装度数（°）':'Package rating (°)','实测 ASKER C':'Measured ASKER C','按厂家包装度数输入':'Use the manufacturer’s hardness scale',
    '填写同一厂家、同一系列的两个包装度数，以及它们在同一条件下实测的 ASKER C 读数。':'Enter two package ratings from the same manufacturer and series, with their ASKER C readings measured under the same conditions.',
    '包装标尺':'Manufacturer scale','德系标称度数':'German nominal scale','红双喜标称度数':'DHS nominal scale','蝴蝶标称度数':'Butterfly nominal scale','其他厂家标称度数':'Other manufacturer scale',
    '当前海绵包装度数（°）':'Sponge package rating (°)','应用到海绵硬度':'Apply sponge hardness',
    'OX 无海绵，海绵硬度不参与计算。':'OX has no sponge, so sponge hardness does not enter the calculation.',
    'Grass D.TecS 配海绵版厂家标称 47.5°。':'The manufacturer rates the sponge-backed Grass D.TecS at 47.5°.',
    '填齐两个参照点和当前包装度数后，可在两点之间插值。':'Enter both reference points and the package rating to interpolate between them.',
    '参照 2 的包装度数和实测硬度均须高于参照 1。':'The package rating and measured hardness at reference 2 must both exceed those at reference 1.',
    '实测读数须在 10–90 ASKER C 之间。':'Measured hardness must be between 10 and 90 ASKER C.',
    '上旋':'Topspin','下旋':'Backspin','左侧旋':'Left sidespin','右侧旋':'Right sidespin','轴旋':'Axial spin','不转':'No spin','混合旋转':'Mixed spin',
    '侧上旋':'Topspin with sidespin','侧下旋':'Backspin with sidespin','近乎不转':'Negligible spin','旋转类型':'Spin type',
    '逐拍误差的第 90 百分位分别为 0.556 m/s 和 7.447 转/秒。按速度和自旋分别排序，各取第 1,461 条。改装器材或移动球拍在实战中的误差仍需单独测量。':'The 90th-percentile errors are 0.556 m/s and 7.447 revolutions/s. For each metric, this is the 1,461st error in ascending order. Modified equipment and moving rackets in play need separate measurements.',
    '设定球心坐标':'Configured ball-center coordinates','实际球拍接触点':'Actual racket contact point',
    '未发生碰拍，无实测接触量。':'No racket contact occurred. No impact measurements are available.',
    '固定接触系数':'Hold contact coefficients fixed',
    '开启时保留当前模型的完整系数。可再手动输入独立测量值；更改入射速度后，固定系数仍保持原值。':'Starts with the full-precision model values. You may enter independently measured values. The coefficients stay fixed as incoming speed changes.',
    '固定模型系数':'Fixed model coefficients','手动固定系数':'Manually set coefficients','固定系数（来源未记录）':'Fixed coefficients (source unrecorded)',
    '材料参考样品及插值权重':'Material reference specimens and interpolation weights',
    '参考样品 #':'Reference specimen #','材料基准权重':'Material reference weight',
    '训练集法向速度下限':'Training normal speed minimum','训练集法向速度上限':'Training normal speed maximum',
    '训练集滑速下限':'Training slip speed minimum','训练集滑速上限':'Training slip speed maximum',
    '原样品留出数':'Original specimen hold-out count','原样品平均速度矢量误差':'Original specimen mean velocity vector error','原样品平均自旋矢量误差':'Original specimen mean spin vector error','超出范围的参考样品':'Specimens outside their calibration range',
    '训练集法向速度范围':'Training normal speed range','滑速范围':'Slip speed range',
    '原样品留出误差（向量差模长的平均值）':'Original specimen hold-out errors (mean vector error norms)',
    '上述误差只适用于原样品；当前改装或固定系数的误差需另测。':'These errors apply to the original specimen. Modified equipment and fixed coefficients require separate validation.',
    '法向撞击速度':'Normal impact speed','触球点切向滑速':'Tangential slip speed at contact',
    '标称法向自旋保留比例':'Nominal normal-axis spin retention','实际法向自旋保留比例':'Applied normal-axis spin retention',
    '假定时长与峰值倾角':'Assumed contact duration and peak tip angle',
    '对同一击球改变假定触球时长，比较峰值顶部倾角。真实颗粒形变仍需高速影像验证。':'Compare peak tip angle for the same impact with different assumed contact durations. High-speed imaging is needed to validate the estimated pip shape.',
    '实测输入':'Measured inputs','材料估算':'Material estimate','实验基准':'Experimental reference','实验参考样品':'Reference specimen',
    '生胶 · 等效材料估算':'Soft short pips · Equivalent material estimate','OX 无海绵':'OX, no sponge',
    '选择样品会载入实验对应的套胶、海绵厚度和底板。海绵、胶料硬度与底板刚度的起始值为模型假设。':'Choosing a specimen loads the rubber, sponge thickness and blade used in the experiment. Initial sponge hardness, rubber hardness and blade stiffness are model assumptions.',
    '使用实测接触系数':'Use measured contact coefficients',
    '输入这套球拍在相近撞击速度下的实测值，可覆盖材料估算。':'Enter measurements from this racket at a similar impact speed to override the material estimate.',
    '面胶与颗粒结构':'Topsheet and pip geometry','碰撞标定':'Impact calibration','引拍与随挥':'Backswing and follow-through',
    '偏角以触球拍面为基准。负值使拍面前倾，正值使拍面后仰。':'Offsets are measured from the racket face at contact. A negative offset closes the face and a positive offset opens it.',
    '挥拍方向与击球位置':'Swing direction and contact position','调整击球点高度与位置 →':'Adjust contact height and position →','底板':'Blade',
    'EI 对应底板中心 15 mm 宽纵向试条的抗弯刚度。':'EI is the flexural rigidity of a 15 mm wide longitudinal strip through the center of the blade.',
    '来球方向与旋转轴':'Incoming direction and spin axis',
    '轴向倾角为 0° 时，方位角 0° 为上旋，±180° 为下旋，±90° 为侧旋。轴向倾角 ±90° 时，球绕飞行方向自旋。':'At zero axial tilt, an azimuth of 0° gives topspin, ±180° gives backspin and ±90° gives sidespin. At ±90° axial tilt, the ball spins about its direction of flight.',
    '触球瞬间的球心高度，以台面为 0 cm。':'Height of the ball center at impact, measured from the tabletop (0 cm).',
    '触球坐标':'Contact coordinates','站位与伸拍偏移':'Stance and reach',
    '前后与横向偏移从脚心量起，竖直偏移从参考肩高量起。向前指向对方球台。':'Forward and lateral reach are measured from the center of the stance. Vertical reach is measured from the reference shoulder height. Forward points toward the opponent.',
    '90°（模型上限）':'90° (model limit)','颗粒直立':'Pips upright','轴压屈曲，倒伏方向未定':'Axial buckling with no preferred bending direction',
    '↑ 拍头':'↑ racket tip','↗ 拍头右侧':'↗ right of tip','→ 拍面右侧':'→ right edge','↘ 拍柄右侧':'↘ right of handle',
    '↓ 拍柄':'↓ handle','↙ 拍柄左侧':'↙ left of handle','← 拍面左侧':'← left edge','↖ 拍头左侧':'↖ left of tip',
    '当前接触系数':'Contact coefficients','当前入射条件超出参考样品的标定范围。':'These incident conditions are outside the specimen’s calibration range.',
    '调整击球点后可查看来球。':'Adjust the contact point to show the incoming trajectory.',
    '上一次台板接触':'the previous table contact','预览边界':'the preview boundary','地面':'Floor',
    '用材已变化，已恢复材料估算。':'Equipment changed. Contact coefficients now use the material estimate.',
    '已应用触球坐标。':'Contact coordinates applied.','已重置':'Reset complete','重置':'Reset','暂停回放':'Pause','播放轨迹':'Play trajectory',
    '来球 · 迎拍':'Incoming · Approaching racket','来球 · 己方落台':'Incoming · Near-side bounce','来球 · 落台前':'Incoming · Before bounce','来球 · 反弹后':'Incoming · After bounce',
    '触拍':'Racket contact','落地':'Hit floor','台面停跳':'Settled on table','落台反弹':'Table rebound','回球飞行':'Return in flight',
    '退出全屏':'Exit full screen','全屏查看':'Full screen','回球首次落台':'First return bounce','·　坐标':'· Coordinates','坐标':'Coordinates',
    '当前时间范围内无接触。':'No contact within the simulated interval.',
    '球与拍面正在分离，请调整拍面朝向或挥拍速度。':'The ball and racket face are moving apart. Adjust the face orientation or swing speed.',
    '来球落台':'Incoming bounce','回球落台':'Return bounce','自定义':'Custom','全部':'All',
    '球台恢复系数以 30 cm 自由落球的撞击速度为参考。设置即时生效。':'Table restitution is referenced to the impact speed of a ball dropped from 30 cm. Changes take effect immediately.',
    '来球落点':'Incoming bounce','位置待修正':'Invalid position','击球点':'Contact','设定位置':'Set position','台面':'Tabletop','回球落点':'Return landing','触网点':'Net contact','落地点':'Floor contact','台面接触':'Table contact','未击中':'Miss',
    '上 / 下旋':'Top / backspin','左 / 右侧旋':'Left / right sidespin','正向轴旋':'Positive axial spin','反向轴旋':'Negative axial spin','当前角动量':'Angular momentum','合量':'Magnitude',
    '回球结果':'Return outcome','出球速度':'Outgoing speed','出射仰角':'Launch elevation','回球总转速':'Return spin rate','上 / 下旋分量':'Top / backspin component','左 / 右侧旋分量':'Sidespin component','正 / 反轴旋分量':'Axial spin component',
    '过网余量':'Net clearance','第一落点':'First landing','落点 X':'Landing X','落点 Y':'Landing Y','落点 Z':'Landing Z','触拍至落点':'Time to landing','落台后速度':'Speed after bounce','落台后总转速':'Spin rate after bounce',
    '台侧':'Table side','技术预设':'Stroke preset','套胶类别':'Rubber type','无':'None','接触系数输入':'Contact coefficient source','使用实测输入':'Measured values','由模型计算':'Model estimate',
    '更新基准':'Update baseline','设为基准':'Set baseline','当前条件与基准相同。':'Current settings match the baseline.',
    '差值为当前减基准。旋转以出球方向为准，正值分别表示上旋、左侧旋和正向轴旋。坐标为球心位置，Z 以台面为零。仅对同类落点计算坐标与时间差；缺失事件以「—」表示。':'Differences are current minus baseline. Relative to the outgoing direction, positive spin components indicate topspin, left sidespin and positive axial spin. Coordinates refer to the ball center, with Z = 0 at the tabletop. Position and time differences are calculated only for matching landing surfaces. A dash marks an unavailable event.',
    '分组':'Group','字段':'Field','单位':'Unit','基准':'Baseline','当前':'Current','差值（当前减基准）':'Difference (current minus baseline)','元数据':'Metadata','场景':'Scenario','系数依据':'Coefficient source','积分步长':'Integration time step','球质量':'Ball mass','球半径':'Ball radius','实验条件':'Experimental settings',
    '球心 X':'Ball center X','球心 Y':'Ball center Y','球心 Z':'Ball center Z','绕拍面法向自旋保留比例':'Spin retention about the racket normal','碰撞采用值':'Impact coefficients used','模型结果':'Model results','超出样品实验速度范围':'Outside the specimen’s measured speed range',
    '拍迹实验室-实验对照.csv':'RallyTrace Lab - experiment comparison.csv'
  });

  i18n.add({
    '正手弧圈':'Forehand loop','迎上旋来球，向前上方摩擦。调低挥拍仰角，比较弧线和落点。':'Brush forward and upward against topspin. Lower the swing elevation to compare the arc and landing point.',
    '反手快拨':'Backhand counter','短颗粒迎击上旋来球。固定击球高度，比较主动快拨与缩短挥拍后的回球。':'Meet topspin with short pips. Hold the contact height fixed and compare an active counter with a shorter stroke.',
    '防守削球':'Defensive chop','来球带上旋并已下降，向前下方削回。改变挥拍仰角，观察下旋与过网高度。':'Chop forward and down against a descending topspin ball. Vary swing elevation to see the change in backspin and net clearance.',
    '长胶挡回':'Long-pips block','近台用轻短动作挡住上旋。减小来球转速，比较回球旋转和颗粒的估算形变。':'Use a short, light block against topspin close to the table. Reduce incoming spin to compare return spin and estimated pip deformation.',
    '拉下旋起板':'Opening loop against backspin','对下降的下旋长球，更多向上提拉。与正手弧圈比较，观察触球后的上旋与弧高。':'Lift upward against a deep, descending backspin ball. Compare topspin and arc height with the forehand loop.',
    '台内摆短':'Short push','迎接上升期的短下旋，用较开拍面轻送回网前。观察对面台上的第一跳和第二跳。':'Take short backspin on the rise and use an open face to play softly near the net. Watch the first and second bounces on the far side.',
    '正手迎前快攻':'Forehand drive','碰到较高的不转球，向前迎击。与反手快拨比较回球速度和第一落点。':'Drive forward into a high, spinless ball. Compare the return speed and first bounce with the backhand counter.',
    '反手弹击下旋':'Backhand punch against backspin','在台边迎击轻下旋，用短促的前上动作弹出。减小挥拍速度，比较两次回球的落点。':'Meet light backspin at the table with a short forward and upward punch. Reduce swing speed and compare the two landing points.',
    '借力挡侧上旋':'Passive block against side-topspin','轻挡带侧旋的上旋球，保留横向来球分量。与主动弹击比较回球转速和落点。':'Block incoming side-topspin lightly, retaining its lateral component. Compare return spin and placement with an active punch.',
    '托挑下旋':'Lift against backspin','用中颗粒在台边托起下旋，向前上方送出。比较拍面稍开或稍合时的过网高度。':'Lift backspin forward and upward close to the table with medium pips. Compare net clearance with the face slightly more open or closed.',
    '斜线拦挡':'Crosscourt block','用中颗粒拦挡侧上旋，拍面朝向斜线。切到俯视，比较改变朝向前后的横向落点。':'Block side-topspin crosscourt with medium pips. Switch to the top view and compare lateral landing positions as you turn the face.',
    '无海绵近台磕挡':'OX close-table chop block','用 OX 长胶在上升期向下轻磕对方弧圈。切换海绵厚度，观察第一落点和反弹。':'Use a light downward chop block with OX long pips to take a loop on the rise. Change sponge thickness to compare the first landing and rebound.',
    '长胶削球 · 小幅退台':'Long-pips chop · short retreat','脚心在端线后 1.06 m，球心在端线后 0.73 m 下降时触拍。与远台反手长胶削球比较站位和接球时机。':'The stance centre is 1.06 m behind the end line. Contact the descending ball 0.73 m behind it. Compare the position and timing with the far-table backhand chop.',
    '远台反手长胶削球':'Far-table backhand chop · long pips','脚心退到端线后 3.01 m，等深落点弧圈反弹到下降期，在端线后 2.70 m 向前下方斜削。距离、速度和旋转为本次训练设定。':'Set up 3.01 m behind the end line. Let the deep loop bounce and descend, then chop forward and down across the table 2.70 m behind the line. Distances, speed and spin are drill settings.',
    'Munivrana 等 · 防守技术与离台距离分区':'Munivrana et al. · defensive play and distance zones',
    '减力挡弧圈':'Soft block against a loop','近台轻挡较强上旋，保持很低的挥拍速度。与主动推送比较回球速度和旋转方向。':'Absorb heavy topspin close to the table with a very slow racket. Compare return speed and spin direction with an active push.',
    '主动推送下旋':'Active push against backspin','用防弧胶向前迎送下旋球。逐渐增加挥拍速度，观察球越网后的飞行距离。':'Push forward into backspin with anti-spin rubber. Gradually increase swing speed and watch how far the ball travels beyond the net.',
    'Butterfly · Larry Hodges 的弧圈教学':'Butterfly · Larry Hodges on looping',
    'Butterfly · Larry Hodges 的搓球落点教学':'Butterfly · Larry Hodges on push placement',
    '特殊奥林匹克运动 · 乒乓球教练手册':'Special Olympics · Table Tennis Coaching Guide',
    'andro · Blowfish 正胶技术说明':'andro · Blowfish short pips',
    '中国香港乒乓总会 · 章别奖励计划手册，第 27 页':'Hong Kong, China Table Tennis Association · Badge Scheme handbook, p. 27',
    'Dr. Neubauer · Diamant 中颗粒技术说明':'Dr. Neubauer · Diamant medium pips',
    'TIBHAR · Grass D.TecS 长胶技术说明':'TIBHAR · Grass D.TecS long pips',
    'Dr. Neubauer · A-B-S 2 SOFT 防弧技术说明':'Dr. Neubauer · A-B-S 2 SOFT anti-spin'
  });

  const ends = {'球网':'the net','上一次台板接触':'the previous table contact','地面':'the floor','预览边界':'the preview boundary'};
  i18n.rule(/^(.+)数值(?:（(.+)）)?$/, (_, label, unit) => t(label) + (unit ? ' (' + unit + ')' : ''));
  i18n.rule(/^当前包装度数超出参照区间（(.+)）。$/, (_, interval) => 'Package rating is outside the reference interval (' + interval + ').');
  i18n.rule(/^(已应用|插值估算) ([\d.]+ ASKER C)$/, (_, state, value) => (state === '已应用' ? 'Applied: ' : 'Interpolated estimate: ') + value);
  i18n.rule(/^距地 ([\d.-]+ m)$/, (_, height) => height + ' above the floor');
  i18n.rule(/^单颗受力\s+法向 ([\d.]+ N) · 切向 ([\d.]+ N)$/, (_, normal, tangential) => 'Force per pip: ' + normal + ' normal · ' + tangential + ' tangential');
  i18n.rule(/^沿受力方向剖开\s*·\s*倒向(.+)$/, (_, direction) => 'Section along the load · Bends toward ' + t(direction));
  i18n.rule(/^法向撞击 (.+) · 切向滑速 (.+)$/, (_, normal, slip) => 'Normal impact speed ' + normal + ' · Tangential slip speed ' + slip);
  i18n.rule(/^下方参数指触拍前一刻。橙线标出己方落台前后的来球，向前回推至(.+)。$/, (_, end) => 'The settings describe the ball just before racket contact. The orange line traces the incoming ball across the near-side bounce, back to ' + ends[end] + '.');
  i18n.rule(/^下方参数指触拍前一刻。按本组条件回推至(.+)，这段轨迹未经过己方台面。$/, (_, end) => 'The settings describe the ball just before racket contact. Tracing back to ' + ends[end] + ' gives no near-side bounce in this segment.');
  i18n.rule(/^自定义 · 基于「(.+)」调整$/, (_, preset) => 'Custom · Based on ' + t(preset));
  i18n.rule(/^当前站位可设的 ([XYZ]) 范围为 ([\d.-]+) 至 ([\d.-]+) m。$/, (_, axis, low, high) => 'At this stance, the available ' + axis + ' range is ' + low + ' to ' + high + ' m.');
  i18n.rule(/^已载入(.+)预设。$/, (_, name) => 'Loaded preset: ' + t(name) + '.');
  i18n.rule(/^(.+)，相对触拍 ([\d.-]+) 秒$/, (_, phase, seconds) => t(phase) + ', ' + seconds + ' s relative to racket contact');
  i18n.rule(/^当前自旋\s+(上旋|下旋) ([\d.]+ r\/s)\s*·\s*(左侧旋|右侧旋) ([\d.]+ r\/s)\s*·\s*轴向 (-?[\d.]+ r\/s)$/, (_, top, speed, side, across, axial) => 'Spin: ' + t(top) + ' ' + speed + ' · ' + t(side) + ' ' + across + ' · Axial ' + axial);
  i18n.rule(/^随时间变化的(.+)曲线$/, (_, metric) => t(metric) + ' over time');
  i18n.rule(/^载入(反胶|正胶|生胶|中颗粒|长胶|防弧胶)(.+)$/, (_, rubber, shot) => 'Load ' + t(shot) + ' (' + t(rubber) + ')');
  i18n.rule(/^来球 (.+) · (.+)\s*／\s*拍面 (.+) · 挥拍 (.+)$/, (_, speed, spin, face, swing) => 'Incoming ' + speed + ' · ' + spin + ' / Face ' + face + ' · Swing ' + swing);
  i18n.rule(/^每行刻度 −([\d.]+) 至 \+([\d.]+) μN·m·s，中央为零$/, (_, low, high) => 'Each row runs from −' + low + ' to +' + high + ' μN·m·s, with zero at the center.');
  i18n.rule(/^基准「(.+)」 · (.+)\s+当前「(.+)」 · (.+)$/, (_, baseline, basis, current, currentBasis) => 'Baseline: ' + t(baseline) + ' · ' + t(basis.trim()) + ' | Current: ' + t(current) + ' · ' + t(currentBasis));
  i18n.rule(/^参数变化（(\d+) 项）$/, (_, count) => 'Changed settings (' + count + ')');
  i18n.rule(/^(位置待修正|击球点|设定位置) · (台面|台面上|台面下) (.+ cm)$/, (_, kind, side, height) => t(kind) + ' · ' + (side === '台面' ? 'at table height' : height + (side === '台面下' ? ' below table' : ' above table')));
  i18n.rule(/^X (.+) m，Y (.+) m$/, (_, x, y) => 'X ' + x + ' m, Y ' + y + ' m');
})();

window.RubberI18n.add({
    '未击中 · 来球继续飞行':'Miss · incoming ball continues','触网 · 后续未判定':'Net contact · outcome unresolved',
    '落台后滑速 ≤ 0.10 m/s。橙色点线展示两个纯滚动假设下的来球。构造示例保留球心速度，最多调整 0.80 转/秒自旋；仅在恰好纯滚动时，多条来球可产生完全相同的反弹状态。':'Exit slip ≤ 0.10 m/s. Orange dotted lines show two approaches assuming pure rolling, with unchanged centre velocity and spin adjusted by up to 0.80 rev/s. At exactly zero slip, different approaches can produce an identical rebound.',
    '击球点超出当前身高和站位估算的伸拍范围。':'The contact point exceeds the estimated reach for this height and stance.',
    '碰网时计算停在首次网接触。后续球路和这一分的结果仍待判定。':'Simulation stops at first net contact. The subsequent trajectory and point outcome are unresolved.',
    '国际乒联规则 2.7 与 2.9 ↗':'ITTF clauses 2.7 and 2.9 ↗'
  });

window.RubberI18n.rule(/^(.+)，相对设定时刻 ([\d.-]+) 秒$/, (_, phase, seconds) => window.RubberI18n.t(phase) + ', ' + seconds + ' s relative to the set instant');

window.RubberI18n.add({
  '站位距端线':'Stance from end line','击球点距端线':'Contact from end line','设定球心距端线':'Set ball centre from end line','端线上':'On the end line',
  '削球站位与退台距离':'Defensive stance and distance from the table',
  '距离沿球台长轴从本方端线量起。站位取两脚中心，击球点取触拍时的球心。教练战术研究把约 1–2.5 m 划为中距离，超过 2.5 m 划为远距离。削球手会随来球长短进退。预设中的距离和球速是训练设定。':'Distances are measured along the length of the table from the player’s end line. Stance refers to the midpoint of the feet, and contact to the ball centre at impact. A coaching study classified roughly 1–2.5 m as mid-distance and over 2.5 m as far. Defenders move in and out with the depth of the ball. Preset distances and speeds are training settings.',
  '教练研究中的战术分区 ↗':'Coaching study on playing zones ↗','比赛中的削球手移动轨迹（图 3）↗':'Match tracking of a defender (Figure 3) ↗'
});
window.RubberI18n.rule(/^端线([前后]) ([\d.]+) m$/, (_,side,m)=>m+' m '+(side==='后'?'behind':'in front of')+' the end line');

window.RubberI18n.add({
  '橙线回推至台面上沿。上沿碰撞缺少独立标定，更早的来球轨迹未重建。':'The orange path ends at the upper table edge. Reconstructing its approach requires an independently calibrated edge impact.',
  '更早的来球将超出 30 m/s 的气动模型范围。橙线显示可反推的部分。':'Rewinding further would exceed the 30 m/s aerodynamic model range. Orange shows the recoverable part of the incoming path.'
});
