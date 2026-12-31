# Waifu Usage 角色动画实验代码地图

[研究结论](../../../docs/research/waifu-motion/README.md) · [命令与本机依赖](../../../docs/research/waifu-motion/05-reproduce.md) · [验收记录](../../../docs/research/waifu-motion/06-validation.md)

这里保留制作、测量与分析代码。历史研究包中的角色预览页面、首页接入、演示打包工具以及原始观测数据单独保存在本机。干净检出可运行 `node --test scripts/waifu/motion-lab/*.test.mjs`。重建依赖本机素材和存储脚本。

## 选入口

|目的|从这里进|
|---|---|
|没有原工程，复核数字|[replay.py](replay.py) 只用 Python 标准库，读取研究包内的逐条观测和物理包，不修改文件|
|单画布接入|[web/engine.mjs](web/engine.mjs) 暴露 `openGemini`、`locate`、`display`、`draw` 和 `dispose`|
|构建|[Build.ps1](Build.ps1) 编排阶段。[Use-Lab.ps1](Use-Lab.ps1) 设置本进程的 E 盘目录。`Direct` 和 `Gemini` 使用隔离的运行名|
|开发新角色|[web/source](web/source/) 含表演、身体约束、道具接触及绘制。[web/kit](web/kit/) 含可变视角的曲面与柔性部件。[Export-Props.ps1](Export-Props.ps1) 导出编辑结果|
|全量本机复核|[verify_results.py](verify_results.py) 核对实物与实验结果，[report.py](report.py) 生成数据台账，[research.py](research.py) 选择可携带资料|

## Gemini 生成链

1. `archive_import.py`、`inspect_nodes.py`、`graph.py` 和 `rig_export.py` 从隔离的母版恢复可求值的控制。`rotation.py` 与 `local.py` 处理旋转符号、关节局部空间和需要补采样的区间。`boundaries.py` 维护不能插值的源片接头。
2. `fiber.py`、`tail.py`、`build.py`、`retune.py` 分别处理尾部表示、源形变、几何和静态属性。`rates.py → lattice.py → predict.py` 再按控制量分配精度，共享跨片段形状并预测相邻值。`verify-lattice.mjs` 检查无损转换前后的一致性。
3. `ink_source.py` 和 `ink_spiral.py` 获取表情曲线及切换，`pencil.py` 编排命名曲线与控制轨。`bundle.mjs` 连接索引和各类对象。`archive_build.py` 与 `minute.py` 构造扩展目录及精确时长样本。`reproduce.py` 对不同构建逐文件比较。
4. `web/stage.mjs` 把真实播放器与内容读取器接起来。`web/worker.mjs` 是联动页的后台入口。`web/cadence.mjs` 处理行为步、相位和预测，`web/motion.mjs` 判定姿势配对，`web/suspended.mjs` 处理提起与反应，`web/pencil.mjs` 恢复面部。`web/pace.mjs` 是单独开关的计时实验。

## 对照与测量

- `image_stats.py` 计算逐帧像素统计，`score.py` 检查正交投影，`exposure.py` 测量两次显示之间的姿势保持误差。`web/cuts.mjs`、`web/framing.mjs` 和 `web/parity.mjs` 覆盖接头、取景与播放器差异。
- `web/home.mjs` 按显式试验参数采集前台提交，`web/sequence.mjs` 定义交互和恢复对照。`analyze.py`、`sustained.py`、`trajectory.py`、`air_cost.py`、`recovery.py`、`startup.py`、`power.py` 分别回答顺序、帧间隔、位移、提起姿势、时钟恢复、首帧与整卡开销问题。
- 历史探索分支保留供复核。`glm_*` 处理另一角色的预测及分层。`video.py` 和 `web/video.mjs` 负责视频编码及浏览器解码对照。`cue_test.py` 和 `web/source` 用于检验从创作控制生成动作。早期候选有各自的输入依赖，不属于最终播放器的运行依赖。
