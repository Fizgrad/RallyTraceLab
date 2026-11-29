(() => {
  'use strict';
  const I=window.RubberI18n;
  I.add({
    '正手弧圈对拉':'Forehand counterloop rally',
    '双方以连续的前上挥拍拉出上旋。':'Both players swing forward and upward to trade topspin loops.',
    '反手削球对弧圈':'Backhand chop against the loop',
    '远台反手削回下旋，近方拉起再攻。':'The defender chops from deep. The near player loops the backspin return.',
    '侧下旋发球接拧拉':'Sidespin-backspin serve and banana flick',
    '上抛发侧下旋短球，远方在台内反手拧拉接发。':'A short serve carries sidespin and backspin. The far player receives with an over-the-table backhand flick.',
    '快攻连续挡':'Drive and block rally',
    '近方迎前快攻，远方以短动作借力挡回。':'The near player steps in to drive. The far player makes compact blocks that use the incoming pace.',
    '搓球后抢拉':'Push rally to opening loop',
    '双方先用开放拍面搓下旋，转为抢拉和封挡。':'Both players push with an open face before the first attack and block.',
    '正手弧圈':'Forehand loop','反手削球':'Backhand chop','侧下旋发球':'Sidespin-backspin serve',
    '反手拧拉':'Backhand banana flick','正手快攻':'Forehand drive','反手挡回':'Backhand block',
    '搓下旋':'Backspin push','反手快挡':'Quick backhand block','台内反手拧拉':'Over-the-table backhand flick',
    '近方':'Near','远方':'Far','未击中':'Miss','抛球':'Toss','未触球':'No contact','来球':'Incoming ball',
    '近方触拍':'Near-side contact','远方触拍':'Far-side contact','近方落台':'Near-side bounce','远方落台':'Far-side bounce',
    '触及台边':'Table-edge contact','球拍与球分离':'Racket misses ball','球与拍面分离':'Ball misses racket face',
    '落地':'Floor contact','触网':'Net contact','发球上抛':'Serve toss','抛球下降':'Toss descending','回合结束':'Rally over','飞行':'In flight',
    '触拍时刻':'Contact time','过网余量':'Net clearance','落点 X / Y':'Bounce X / Y','飞行仰角':'Flight elevation',
    '球速':'Ball speed','转速':'Spin rate','合转速':'Total spin rate','物理量':'Quantity','触拍前':'Before contact','触拍后':'After contact',
    '触球拍面角':'Face angle at impact','挥拍速度':'Racket speed','拍面水平朝向':'Face azimuth','挥拍仰角':'Swing elevation',
    '挥拍水平朝向':'Swing azimuth','击球点 X / Y / Z':'Contact X / Y / Z','球心距台面':'Height above table',
    '拍面角 90° 为竖直。水平角以击球方朝向对方为 0°。':'A face angle of 90° is vertical. A horizontal angle of 0° points straight toward the opponent.',
    '胶皮类别':'Rubber type','海绵厚度':'Sponge thickness','海绵硬度':'Sponge hardness','底板抗弯刚度 EI':'Blade flexural rigidity EI',
    '面胶厚度 / 硬度':'Topsheet thickness / hardness','胶面特性':'Surface grip','颗粒朝向':'Pip orientation','向内':'Inward','向外':'Outward',
    '颗粒长 / 直径 / 净间距':'Pip length / diameter / gap','颗粒胶料硬度':'Pip rubber hardness','顶部 / 纹理':'Pip tip / texture',
    '低摩擦':'Low friction','涩性':'Grippy','黏性':'Tacky','平顶':'Flat','圆顶':'Rounded','锥台':'Truncated cone','光面':'Smooth','条纹':'Ribbed','点纹':'Dotted',
    '此胶皮使用模型参考系数。硬度取模型设定值。':'This rubber uses reference model coefficients. Hardness is a model input.',
    '法向接近速度':'Normal approach speed','接触点切向滑速':'Tangential slip speed at contact',
    '法向恢复系数 eₙ':'Normal restitution eₙ','切向恢复系数 eₜ':'Tangential restitution eₜ','动摩擦系数 μ':'Kinetic friction μ',
    '暂停回合':'Pause rally','播放回合':'Play rally','标准':'Standard','加长':'Extended',
    '落地前未能接到':'No return before the ball reached the floor','未能在规定落台次数内回击':'No return within the allowed table bounces',
    '飞行时间超出计算窗口':'Flight exceeded the simulation time limit','下载原预设 MP4':'Download original preset MP4','下载预设 MP4':'Download preset MP4',
    '来球落点':'Incoming bounce','回球落点':'Return bounce','触网点':'Net contact','落地点':'Floor contact','台面接触':'Table contact',
    '位置待修正':'Check position','击球点':'Contact','设定位置':'Set position',
    '数据许可 · CC BY 4.0':'Data license · CC BY 4.0','慢放动作':'Play in slow motion','记录起点':'Recording start','角速度峰':'Peak angular speed',
    '记录终点':'Recording end','引拍位置':'Backswing','触拍':'Contact','随挥结束':'Follow-through end','峰值前':'Before peak','峰值后':'After peak',
    '随挥':'Follow-through','当前拍面角':'Current face angle',
    '按当前击球条件重建。亮线标记拍心，0 ms 为球拍触球。':'Reconstructed from the current impact settings. The bright line tracks the racket center. Contact occurs at 0 ms.',
    '实球触拍分期 + 挥拍传感器':'Live-ball stroke timing and racket sensors',
    '有球实验的引拍终点至触球平均约 100 ms，触球至随挥终点约 200 ms。':'In the live-ball experiment, the mean time was about 100 ms from the end of the backswing to contact and 200 ms from contact to the end of the follow-through.',
    '另一组斜线正手实验中，引拍最远、拍速最高、随挥最高时，拍心距地约 0.60、1.08、1.63 m。':'In a separate crosscourt forehand experiment, the racket center was about 0.60 m above the floor at maximum backswing, 1.08 m at peak racket speed and 1.63 m at the top of the follow-through.',
    '动作先降低拍心，再向前上方加速。转动节奏取自 5 名职业选手的 128 次无球上旋挥拍，空间幅度随仿真拍速调整。':'The racket center drops before accelerating forward and up. Rotation timing comes from 128 topspin shadow swings by five professionals. The model scales the stroke to the simulated racket speed.',
    '正手基本攻影子挥拍':'Forehand drive shadow swings',
    '6 名职业选手的 195 次正手基本攻用于计算角速度曲线。运动员峰值中位数的组中位为 1353 °/s。':'The angular-speed curve uses 195 forehand drives by six professionals. The median of the players’ individual median peak speeds was 1,353 °/s.',
    '采用基本攻的紧凑转动节奏作为快攻参照。把无球练习的角速度峰对齐到模拟触球，拍速由当前回合设定。':'This drive uses the compact rotation timing of a basic attacking stroke. The shadow-swing peak is aligned with simulated contact. The rally settings determine racket speed.',
    '运动员录像分析 + 关节角参照':'Player video analysis and joint-angle references',
    '三位削球手对强上旋时，研究报道引拍顶点、触球与随挥末的肘角约为 70°、110°、150°。':'For three choppers returning heavy topspin, reported elbow angles were about 70° at the top of the backswing, 110° at contact and 150° at the end of the follow-through.',
    '从身体左侧较高位置引拍，向前、向下方削球并伸肘。资料给出肘角和运动方向，拍面角与挥拍时长按本回合建模。':'The racket starts high to the player’s left and cuts forward and down as the elbow extends. The study supplies elbow angles and stroke direction. The rally model supplies face angle and stroke duration.',
    '有球光学分期':'Optical timing with a ball',
    '拧拉后接反手快挡的击球阶段为 100 ± 10 ms，随挥为 90 ± 30 ms，数值为 10 人均值 ± 标准差。':'For a backhand block following a banana flick, the hitting phase lasted 100 ± 10 ms and the follow-through 90 ± 30 ms (mean ± SD across ten players).',
    '以接近来球的短动作迎击，触球后快速收拍。时间参考拧拉之后的反手快挡，当前回合的拍速、幅度随来球变化。':'A short movement meets the incoming ball, followed by a quick recovery. The timing comes from a backhand block after a flick. Racket speed and stroke length vary with the incoming ball.',
    '发球研究分析窗 + 运动学重建':'Serve analysis windows and kinematic reconstruction',
    '发球研究按触球前 150 ms 与触球后 200 ms 分析拍面和拍尖运动。这是研究选取的观察窗。':'The serve study tracked the racket face and tip over a window from 150 ms before contact to 200 ms after contact.',
    '抛球下降后，球拍向侧前下方摩擦。不同选手可用不同随挥产生相近效果，这里展示一种侧下旋发球路径。':'As the tossed ball descends, the racket brushes sideways, forward and down. Players can produce similar serves with different follow-throughs. This is one sidespin-backspin serve path.',
    '小样本实球光学分期 · 预印本':'Small-sample live-ball optical study · preprint',
    '4 人反手组从引拍末到触球的中位数为 60 ms，触球到随挥末为 90 ms，后者四分位范围 70–90 ms。':'In the four-player backhand group, the median was 60 ms from backswing end to contact and 90 ms from contact to follow-through end. The latter interval had an interquartile range of 70–90 ms.',
    '台内引拍空间较小，前臂转动带动拍头从侧方绕向前上。此处使用反手拧拉对照组的时相。':'Limited space over the table shortens the backswing. Forearm rotation brings the racket head around the side of the ball, forward and up. Timing comes from the backhand-flick comparison group.',
    '正手搓影子挥拍':'Forehand push shadow swings',
    '6 名职业选手的 155 次正手搓用于计算角速度曲线。运动员峰值中位数的组中位约为 963 °/s。':'The angular-speed curve uses 155 forehand pushes by six professionals. The median of the players’ individual median peak speeds was about 963 °/s.',
    '开放拍面向前下方送切。转动节奏取自无球正手搓的记录，用于近台搓球示意。':'The open racket face cuts forward and down. Rotation timing comes from recorded forehand shadow pushes and illustrates a close-to-table push.',
    'Tabrizi、Javani、Pashazadeh · 正手挥拍原始数据（2020，V2）':'Tabrizi, Javani and Pashazadeh · Forehand stroke dataset (2020, v2)',
    '16 人完成三种无球正手练习。球拍安装 BNO055，按 100 Hz 采集。原数据 CC BY 4.0，本站重新统计职业组的三轴陀螺合角速度。':'Sixteen players performed three forehand shadow drills. A racket-mounted BNO055 sampled at 100 Hz. We recalculated the magnitude of the professionals’ three-axis angular velocity from the CC BY 4.0 data.',
    'Bańkosz 与 Winiarski · 触球时刻与正手弧圈分期（2020）':'Bańkosz and Winiarski · Contact timing and phases of the forehand loop (2020)',
    '7 名高水平选手回击发球机送出的上旋球。球拍压电传感器识别触球，手部传感器识别挥拍方向变化。表 2 给出各阶段组均值。':'Seven advanced players returned machine-fed topspin. A piezoelectric racket sensor detected contact and a hand sensor detected changes in stroke direction. Table 2 reports mean phase durations.',
    'Malagoli Lanzoni 等 · 正手弧圈拍心位置（2021）':'Malagoli Lanzoni et al. · Racket-center position in the forehand loop (2021)',
    '10 名意大利右手横拍竞技选手完成斜线和直线正手上旋。表 1 列出拍心距地高度和峰值拍速，最低点早于最远引拍点。':'Ten Italian competitive players using a right-handed shakehand grip hit crosscourt and down-the-line forehand topspin. Table 1 gives racket-center heights above the floor and peak racket speed. The lowest point preceded maximum backswing.',
    '唐建军、吴秀文 · 高水平削攻运动员的削球动作':'Tang Jianjun and Wu Xiuwen · Chopping technique in high-level defenders',
    '作者分析梁戈亮、童玲、陈新华的削球。第 3.1 节描述对付强上旋时的高引拍、向前右下方挥拍和肘部伸展。':'The authors examined the chops of Liang Geliang, Tong Ling and Chen Xinhua. Section 3.1 describes a high backswing, a forward-right-down stroke and elbow extension against heavy topspin.',
    '反手拧拉后衔接快挡 · Qualisys 光学测量（2026）':'From backhand flick to quick block · Qualisys optical tracking (2026)',
    '10 名国家一级右手横拍选手完成多球练习。200 Hz 采样，每种组合每人取 3 次。表 3 的时长对应拧拉之后的快挡。':'Ten national first-class players using a right-handed shakehand grip performed multiball drills. The study sampled three trials per combination per player at 200 Hz. Table 3 gives phase durations for the block following the flick.',
    'Jin 等 · 台内反手拧拉与正手反拧的对照（预印本）':'Jin et al. · Over-the-table backhand and forehand reverse flicks (preprint)',
    '4 名高水平男子右手横拍选手，200 Hz 光学记录并结合高速摄影。此处采用表 4 的反手对照组，限定为台内短球。':'Four advanced male players using a right-handed shakehand grip were recorded using 200 Hz optical tracking and high-speed video. We use the backhand comparison group from Table 4 for short balls over the table.',
    'Iino 等 · 国际级与大学选手发球动作捕捉（2021）':'Iino et al. · Motion capture of serves by international and university players (2021)',
    '5 名退役国际精英与 8 名大学选手各发三种球。研究以 200 Hz 记录动作，用 2000 Hz 摄影定位触球，并分别分析触球前与随挥。':'Five retired international elite players and eight university players each performed three serves. Motion capture ran at 200 Hz, and 2,000 Hz video identified contact. The researchers analyzed pre-contact motion and follow-through separately.'
  });
  I.rule(/^第 (\d+) 拍\s{2,}([\d.]+ s)$/,(_,n,clock)=>'Stroke '+n+'    '+clock);
  I.rule(/^(定位)?第 (\d+) 拍 · (近方|远方) · (.+)$/,(_,jump,n,side,stroke)=>(jump?'Jump to stroke ':'Stroke ')+n+' · '+I.t(side)+' · '+I.t(stroke));
  I.rule(/^第 (\d+) 拍 · 飞行$/,(_,n)=>'Stroke '+n+' · In flight');
  I.rule(/^(近方|远方) · (.+)$/,(_,side,stroke)=>I.t(side)+' · '+I.t(stroke));
  I.rule(/^(标准|加长) · (\d+) 拍$/,(_,length,n)=>I.t(length)+' · '+n+' strokes');
  I.rule(/^已重算 · (\d+) 次触拍(?: · (.+))?$/,(_,n,why)=>'Recalculated · '+n+' contacts'+(why?' · '+I.t(why):''));
  I.rule(/^碰撞参考样品为 (.+)。硬度取模型设定值。$/,(_,rubber)=>'Reference rubber for impact: '+I.t(rubber)+'. Hardness is a model input.');
  I.rule(/^(.+)，([\d.]+) 秒$/,(_,phase,t)=>I.t(phase)+', '+t+' s');
  I.rule(/^(角速度峰|触拍)(后|前) (\d+) 毫秒$/,(_,event,side,ms)=>ms+' ms '+(side==='前'?'before ':'after ')+(event==='触拍'?'contact':'peak angular speed'));
  I.rule(/^职业组无球练习 #(\d+) · 100 Hz 实录。拍心固定，亮线标记拍尖；0 ms 对齐角速度峰。$/,(_,id)=>'Professional shadow swing #'+id+', recorded at 100 Hz. The racket center stays fixed. The bright line follows the tip. Peak angular speed is at 0 ms.');
  I.rule(/^(\d+) 名职业选手，(\d+) 次挥拍。曲线按组内典型峰值 (\d+) °\/s 换算，0 ms 为无球练习的角速度峰。$/,(_,players,trials,peak)=>players+' professionals, '+trials+' swings. The curve is scaled to the group’s typical peak of '+peak+' °/s. The shadow-swing angular speed peaks at 0 ms.');
  I.rule(/^(位置待修正|击球点|设定位置) · (台面下|台面上|台面) ([\d.]+) cm$/,(_,kind,where,cm)=>I.t(kind)+' · '+(where==='台面'?'At table level':cm+' cm '+(where==='台面下'?'below':'above')+' table'));
})();
