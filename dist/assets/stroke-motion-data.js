/* Local +X points toward the receiver, +Y toward the striker's left, +Z up.
 * pre/post are model windows (s) around contact. arc is lateral/vertical
 * curvature (m); turn is pre/post yaw then pre/post roll (deg). These last
 * two are retargeting controls, not measured positions or joint angles.
 * activity samples angular-speed magnitude at quarter-phases on each side of
 * the shadow-swing peak, normalized to one. See model/extract-stroke-motion.py.
 */
(() => {
  'use strict';
  const sources={
    lobSmashGuide:{
      title:'Larry Hodges · 扣杀高球的击球时机与站位',
      url:'https://www.tabletenniscoaching.com/node/38',
      summary:'教练建议依落点和旋转调整站位，在略高于眼睛的位置迎球，可选上升期或下降期。此处用作高位击球的技术参照。'
    },
    lobGuide:{
      title:'Larry Hodges · 防守放高球的上挥与落点',
      url:'https://www.tabletenniscoaching.com/node/37',
      summary:'教练建议先到位侧身，以向上为主的挥拍抬高弧线，通过摩擦加入上旋或侧旋，尽量把落点放深。'
    },
    driveCapture:{
      title:'Huang 等 · 精英大学选手的正反手攻球（2013）',
      url:'https://isbweb.org/images/conferences/isb-congresses/2013/poster/ps1-12d.pdf',
      summary:'6 名台湾男子精英大学选手，以 250 Hz 光学系统记录接上旋或下旋发球后直线、斜线攻球。表 1 分别报告出球初速、拍头峰速与向上挥拍时间。'
    },
    pipsLift:{
      title:'Dr. Neubauer · Diamant 中颗粒器材说明',
      url:'https://www.drneubauer.com/shop.php?cat=2&cat_s=0&lang=en&prod=40'
    },
    antiPush:{
      title:'Dr. Neubauer · A-B-S 2 Soft 器材说明',
      url:'https://www.drneubauer.com/shop.php?cat=1&cat_s=8&lang=&prod=138'
    },
    annotatedGames:{
      title:'Extended OpenTTGames · 120 fps 逐帧击球标注',
      url:'https://github.com/moamal01/table_tennis_data/tree/36471a76b969a0340df59258a813bf8214e68e7c',
      summary:'从 12 场侧视比赛提取相邻异侧击球的时间差，按接球技术合并。只计两拍间有一次落台的回球，接发球要求两次。统计按拍加权，球员水平与器材未知。'
    },
    proVideo:{
      title:'LATTE-MV · 王艺迪对佐藤瞳，原片与三维估计',
      url:'https://sastry-group.github.io/LATTE-MV/static/videos/ppr_recons1_.mp4#t=2,4.2',
      summary:'第 2.0 至 4.2 秒，左侧选手引拍后向前挥出并退回，右侧选手在近台低位伸拍迎球。左栏是比赛画面，右栏是单目估计。此剪辑以 15 fps 播放，仅作动作次序参照。'
    },
    wttMatch:{
      title:'WTT · 王艺迪对佐藤瞳，新加坡杯赛女单四分之一决赛',
      url:'https://www.youtube.com/watch?v=SME86ptr1w0'
    },
    tabrizi:{
      title:'Tabrizi、Javani、Pashazadeh · 正手挥拍原始数据（2020，V2）',
      url:'https://data.mendeley.com/datasets/b7bc9y232m/2',
      summary:'16 人完成三种无球正手练习。球拍安装 BNO055，按 100 Hz 采集。原数据 CC BY 4.0，本站重新统计职业组的三轴陀螺合角速度。',
      license:'https://creativecommons.org/licenses/by/4.0/'
    },
    topspinTime:{
      title:'Bańkosz 与 Winiarski · 触球时刻与正手弧圈分期（2020）',
      url:'https://doi.org/10.1155/2020/8413948',
      summary:'7 名高水平选手回击发球机送出的上旋球。球拍压电传感器识别触球，手部传感器识别挥拍方向变化。表 2 给出各阶段组均值。'
    },
    topspinHeight:{
      title:'Malagoli Lanzoni 等 · 正手弧圈拍心位置（2021）',
      url:'https://doi.org/10.3390/app11115178',
      summary:'10 名意大利右手横拍竞技选手完成斜线和直线正手上旋。表 1 列出拍心距地高度和峰值拍速，最低点早于最远引拍点。'
    },
    chopVideo:{
      title:'唐建军、吴秀文 · 高水平削攻运动员的削球动作',
      url:'https://sasportssience.blob.core.windows.net/ijtts/IJTTS_3_pdf%20files/IJTTS_3_107_110_Tang%20and%20Wu_An%20analysis%20of%20characteristics.pdf',
      summary:'作者分析梁戈亮、童玲、陈新华的削球。第 3.1 节描述对付强上旋时的高引拍、向前右下方挥拍和肘部伸展。'
    },
    blockCapture:{
      title:'反手拧拉后衔接快挡 · Qualisys 光学测量（2026）',
      url:'https://doi.org/10.3390/s26092818',
      summary:'10 名国家一级右手横拍选手完成多球练习。200 Hz 采样，每种组合每人取 3 次。表 3 的时长对应拧拉之后的快挡。'
    },
    flickCapture:{
      title:'Jin 等 · 台内反手拧拉与正手反拧的对照（预印本）',
      url:'https://arxiv.org/abs/2601.07363',
      summary:'4 名高水平男子右手横拍选手，200 Hz 光学记录并结合高速摄影。此处采用表 4 的反手对照组，限定为台内短球。'
    },
    serveCapture:{
      title:'Iino 等 · 国际级与大学选手发球动作捕捉（2021）',
      url:'https://revistaseug.ugr.es/index.php/IJRSS/en/article/view/33349',
      summary:'5 名退役国际精英与 8 名大学选手各发三种球。研究以 200 Hz 记录动作，用 2000 Hz 摄影定位触球，并分别分析触球前与随挥。'
    }
  };
  // The professional participants' median is computed within each person
  // first. Repeated swings therefore do not increase an athlete's weight.
  const profiles={
    loop:{
      label:'正手弧圈',basis:'实球触拍分期 + 挥拍传感器',sourceIds:['topspinTime','topspinHeight','tabrizi','annotatedGames','proVideo','wttMatch'],
      pre:.10,post:.20,arc:[.055,-.065],turn:[-16,13,-24,17],
      activity:[.4624,.5399,.7146,.8448,1,.7706,.1178,.0532,.0436],
      imu:{trials:128,players:5,windowMs:[115,205],peakDps:1852.3,peakIqrDps:[1289.2,1929.5]},
      observations:['有球实验的引拍终点至触球平均约 100 ms，触球至随挥终点约 200 ms。',
        '另一组斜线正手实验中，引拍最远、拍速最高、随挥最高时，拍心距地约 0.60、1.08、1.63 m。'],
      note:'动作先降低拍心，再向前上方加速。转动节奏取自 5 名职业选手的 128 次无球上旋挥拍，空间幅度随仿真拍速调整。'
    },
    drive:{
      label:'正手快攻',basis:'有球攻球时相 + 正手无球转动记录',sourceIds:['tabrizi','driveCapture'],
      pre:.170,post:.1225,arc:[.038,-.018],turn:[-12,10,-16,13],
      activity:[.359,.4457,.5586,.7527,1,.5133,.1188,.0481,.0368],
      imu:{trials:195,players:6,windowMs:[80,122.5],peakDps:1353.0,peakIqrDps:[979.0,1779.8]},
      observations:['6 名职业选手的 195 次正手基本攻用于计算角速度曲线。运动员峰值中位数的组中位为 1353 °/s。'],
      note:'前挥示意取 170 ms，依据实球正手攻球四种条件的向上挥拍均值（162–178 ms）。转动波形与随挥时窗取自正手无球记录，模拟触球对齐波形峰值。'
    },
    backhandDrive:{
      label:'反手快拨与弹击',basis:'有球光学测量 · 反手攻球参照',sourceIds:['driveCapture'],
      pre:.105,post:.12,arc:[-.038,-.018],turn:[12,-10,16,-13],
      observations:['6 名精英大学选手的反手攻球，四种来球旋转及线路条件下，向上挥拍阶段的组均值为 100–111 ms。'],
      note:'预设采用 105 ms 前挥作为近似。研究测量了反手攻球；短颗粒快拨和生胶弹击的握拍、随挥及空间幅度仍为示意。'
    },
    smash:{
      label:'正手扣杀高球',basis:'教练技术说明 · 高位扣杀重建',sourceIds:['lobSmashGuide'],
      pre:.17,post:.16,arc:[-.115,.055],turn:[-23,15,-16,18],
      observations:['来球落台后观察弹跳与旋转，调整站位，在较高位置向前扣击。'],
      note:'当前拍心从持拍侧较高的位置向前挥出并收拍。击球高度、拍面和拍速取本次设定；前挥与随挥时长为动作示意。'
    },
    lob:{
      label:'正手放高球',basis:'教练技术说明 · 远台上托重建',sourceIds:['lobGuide'],
      pre:.20,post:.19,arc:[-.068,-.045],turn:[-14,10,-20,16],
      observations:['拍心从低位向前上方托送，拍面与挥拍方向共同影响出球弧线和旋转。'],
      note:'回到远台后低位引拍，向上挥到身前。时相与握拍转动为示意；高球的弧顶与落点由实际出球状态积分得到。'
    },
    pipsLift:{
      label:'中颗粒托挑',basis:'器材预设 · 动作重建',sourceIds:['pipsLift'],
      pre:.06,post:.09,arc:[.015,-.018],turn:[-6,4,-8,6],observations:[],
      note:'按当前设定向前上方托起下旋球。此动作缺少对应的实球姿态和时相测量，前挥、随挥与拍面转动均为示意。'
    },
    antiPush:{
      label:'防弧推送',basis:'器材预设 · 动作重建',sourceIds:['antiPush'],
      pre:.0825,post:.1775,arc:[.015,0],turn:[-6,4,-8,6],observations:[],
      note:'按当前设定向前推送，拍速和拍面由操作者指定。此动作缺少对应的球拍传感器记录。'
    },
    chop:{
      label:'反手削球',basis:'运动员录像分析 + 关节角参照',sourceIds:['chopVideo','proVideo','wttMatch','annotatedGames'],
      pre:.19,post:.22,arc:[.070,.090],turn:[17,-11,19,-14],
      observations:['三位削球手对强上旋时，研究报道引拍顶点、触球与随挥末的肘角约为 70°、110°、150°。'],
      note:'录像研究描述了对强上旋时举拍高过左肩，再向前右下方挥拍。模型对向下削上旋的动作以估计肩高作为引拍参考，受手臂长度和拍速限制。未实测每位选手的肩位与拍面角。'
    },
    block:{
      label:'反手快挡',basis:'有球光学分期',sourceIds:['blockCapture','annotatedGames'],
      pre:.10,post:.09,arc:[-.012,.012],turn:[5,-4,5,-3],
      observations:['拧拉后接反手快挡的击球阶段为 100 ± 10 ms，随挥为 90 ± 30 ms，数值为 10 人均值 ± 标准差。'],
      note:'以接近来球的短动作迎击，触球后快速收拍。时间参考拧拉之后的反手快挡，当前回合的拍速、幅度随来球变化。'
    },
    serve:{
      label:'侧下旋发球',basis:'发球研究分析窗 + 运动学重建',sourceIds:['serveCapture'],
      pre:.15,post:.20,arc:[.055,.022],turn:[-28,22,-32,27],
      observations:['发球研究按触球前 150 ms 与触球后 200 ms 分析拍面和拍尖运动。这是研究选取的观察窗。'],
      note:'抛球下降后，球拍向侧前下方摩擦。不同选手可用不同随挥产生相近效果，这里展示一种侧下旋发球路径。'
    },
    flick:{
      label:'台内反手拧拉',basis:'小样本实球光学分期 · 预印本',sourceIds:['flickCapture','annotatedGames'],
      pre:.06,post:.09,arc:[-.044,.018],turn:[27,-23,32,-26],
      observations:['4 人反手组从引拍末到触球的中位数为 60 ms，触球到随挥末为 90 ms，后者四分位范围 70–90 ms。'],
      note:'台内引拍空间较小，前臂转动带动拍头从侧方绕向前上。此处使用反手拧拉对照组的时相。'
    },
    push:{
      label:'搓下旋',basis:'正手搓影子挥拍',sourceIds:['tabrizi','annotatedGames'],
      pre:.0825,post:.1775,arc:[.015,.022],turn:[-6,4,-8,6],
      activity:[.5218,.6152,.7476,.8471,1,.6101,.1645,.0594,.0436],
      imu:{trials:155,players:6,windowMs:[82.5,177.5],peakDps:962.6,peakIqrDps:[835.4,1030.8]},
      observations:['6 名职业选手的 155 次正手搓用于计算角速度曲线。运动员峰值中位数的组中位约为 963 °/s。'],
      note:'开放拍面向前下方送切。转动节奏取自无球正手搓的记录，用于近台搓球示意。'
    }
  };
  // Q1, median and Q3 rounded to milliseconds; see model/extract-rally-cadence.py.
  // The hand and technique must match the source label for the receiving stroke.
  const cadence={
    loop:{n:217,clips:11,ms:[542,717,825]},chop:{n:10,clips:4,ms:[694,750,790]},
    block:{n:88,clips:7,ms:[365,396,471]},flick:{n:42,clips:9,ms:[510,683,715]},
    push:{n:69,clips:9,ms:[683,742,792]}
  };
  // Initial ball speed, not peak racket-head velocity. Table 1, Huang et al.
  // Pairs are mean and SD in m/s; columns are straight and diagonal drives.
  const driveBallSpeed={
    drive:{top:[[17.905,1.609],[18.711,1.236]],back:[[15.857,2.031],[17.428,1.057]]},
    backhandDrive:{top:[[13.546,1.791],[15.244,.773]],back:[[14.202,1.203],[14.288,.815]]}
  };
  const api={profiles,sources,cadence,driveBallSpeed};
  if(typeof module!=='undefined'&&module.exports) module.exports=api;
  if(typeof window!=='undefined') window.RubberStrokeMotionData=api;
})();
