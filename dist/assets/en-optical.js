// English labels for comparing optical tracks and simulation.
window.RubberI18n.add({
    '对照实测球路':'Compare measured flight','实测球路对照':'Measured flight comparison','球路记录':'Track',
    '使用单人「物理环境」中的空气和球台参数':'Use the air and table parameters from the single-shot environment panel','数据许可':'Data licence','导入自己的球路':'Import your own track','球路 CSV':'Track CSV','计算实测对照':'Compare this track',
    '导入单段自由飞行或一次落台的球心记录。CSV 表头为 t,x,y,z，单位为秒和米。原点为台面中心，X 指向对方，Y 沿台宽，Z 向上，三轴构成右手系。填写同一坐标系的碰台前实测自旋（右手定则，转/秒）。文件仅在本机读取。':'Import ball-centre positions for one flight or bounce. Use the CSV header t,x,y,z, in seconds and metres. Set the origin at tabletop centre, X towards the opponent, Y across the width and Z up, in a right-handed frame. Enter the measured pre-bounce spin in that frame (right-hand rule, rev/s). Files are read on this device.',
    '用最初七帧估计平移速度，输入测得的自旋，再向前积分。内置记录固定使用默认空气和球台参数。对照场景与发球机实验一致，只有球台。预测碰台时不使用后续观测修正轨迹。':'Velocity is estimated from the first seven frames. The model then integrates forward using measured spin. Built-in records use a fixed air and table configuration. The scene contains only the table, matching the launcher setup. Later observations are reserved for comparison.',
    '示例取原始记录 #000、#001，以及模型错过实测落台的 #170。完整样本的误差分布见「模型说明」。':'Examples include original tracks #000 and #001, and #170 where the model misses the observed bounce. See the model guide for errors across the full evaluation set.',
    'SpinDOE 原始数据 ↗':'Original SpinDOE data ↗','● 光学观测':'● Observed','━ 模型预测':'━ Predicted','○ 初始化七帧':'○ Initial seven frames',
    '首次落台水平误差':'First bounce · horizontal error','实测落台后 100 ms 三维误差':'100 ms after observed bounce · 3D error',
    '实测与预测球路的侧视图及俯视图':'Side and top views of observed and predicted flight','实测未识别落台':'No resolved observed bounce',
    '预测未碰台':'No predicted table contact','该时刻缺少可比位置':'No comparable position at this time',
    '请选择小于 1 MB 的 CSV。':'Select a CSV smaller than 1 MB.','表头应为 t,x,y,z。':'Use the header t,x,y,z.',
    '需要 10 至 5000 帧。':'Supply 10 to 5,000 frames.','请检查米制坐标及严格递增的时间。':'Check the metric coordinates and strictly increasing timestamps.',
    '每段最多 5 秒，最初七帧须在 60 ms 内。':'Use up to 5 seconds per track, with the first seven frames within 60 ms.',
    '请填写实测三轴自旋。':'Enter the three measured spin components.','初始观测太靠近落台，请保留更多落台前的帧。':'The bounce is too close to initialization. Include more pre-bounce frames.',
    '输入超出本工具的球速或自旋范围。':'The input exceeds the supported speed or spin range.'
});
