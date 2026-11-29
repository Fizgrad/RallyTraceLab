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
      label:'正手弧圈',basis:'实球触拍分期 + 挥拍传感器',sourceIds:['topspinTime','tabrizi','topspinHeight'],
      pre:.10,post:.20,arc:[.055,-.065],turn:[-16,13,-24,17],
      activity:[.4624,.5399,.7146,.8448,1,.7706,.1178,.0532,.0436],
      imu:{trials:128,players:5,windowMs:[115,205],peakDps:1852.3,peakIqrDps:[1289.2,1929.5]},
      observations:['有球实验的引拍终点至触球平均约 100 ms，触球至随挥终点约 200 ms。',
        '另一组斜线正手实验中，引拍最远、拍速最高、随挥最高时，拍心距地约 0.60、1.08、1.63 m。'],
      note:'动作先降低拍心，再向前上方加速。转动节奏取自 5 名职业选手的 128 次无球上旋挥拍，空间幅度随仿真拍速调整。'
    },
    drive:{
      label:'正手快攻',basis:'正手基本攻影子挥拍',sourceIds:['tabrizi'],
      pre:.080,post:.1225,arc:[.038,-.018],turn:[-12,10,-16,13],
      activity:[.359,.4457,.5586,.7527,1,.5133,.1188,.0481,.0368],
      imu:{trials:195,players:6,windowMs:[80,122.5],peakDps:1353.0,peakIqrDps:[979.0,1779.8]},
      observations:['6 名职业选手的 195 次正手基本攻用于计算角速度曲线。运动员峰值中位数的组中位为 1353 °/s。'],
      note:'采用基本攻的紧凑转动节奏作为快攻参照。把无球练习的角速度峰对齐到模拟触球，拍速由当前回合设定。'
    },
    chop:{
      label:'反手削球',basis:'运动员录像分析 + 关节角参照',sourceIds:['chopVideo'],
      pre:.19,post:.22,arc:[-.070,.090],turn:[17,-11,19,-14],
      observations:['三位削球手对强上旋时，研究报道引拍顶点、触球与随挥末的肘角约为 70°、110°、150°。'],
      note:'从身体左侧较高位置引拍，向前、向下方削球并伸肘。资料给出肘角和运动方向，拍面角与挥拍时长按本回合建模。'
    },
    block:{
      label:'反手快挡',basis:'有球光学分期',sourceIds:['blockCapture'],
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
      label:'台内反手拧拉',basis:'小样本实球光学分期 · 预印本',sourceIds:['flickCapture'],
      pre:.06,post:.09,arc:[-.044,.018],turn:[27,-23,32,-26],
      observations:['4 人反手组从引拍末到触球的中位数为 60 ms，触球到随挥末为 90 ms，后者四分位范围 70–90 ms。'],
      note:'台内引拍空间较小，前臂转动带动拍头从侧方绕向前上。此处使用反手拧拉对照组的时相。'
    },
    push:{
      label:'搓下旋',basis:'正手搓影子挥拍',sourceIds:['tabrizi'],
      pre:.0825,post:.1775,arc:[.015,.022],turn:[-6,4,-8,6],
      activity:[.5218,.6152,.7476,.8471,1,.6101,.1645,.0594,.0436],
      imu:{trials:155,players:6,windowMs:[82.5,177.5],peakDps:962.6,peakIqrDps:[835.4,1030.8]},
      observations:['6 名职业选手的 155 次正手搓用于计算角速度曲线。运动员峰值中位数的组中位约为 963 °/s。'],
      note:'开放拍面向前下方送切。转动节奏取自无球正手搓的记录，用于近台搓球示意。'
    }
  };
  const api={profiles,sources};
  if(typeof module!=='undefined'&&module.exports) module.exports=api;
  if(typeof window!=='undefined') window.RubberStrokeMotionData=api;
})();
