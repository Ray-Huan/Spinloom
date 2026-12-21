# Spinloom

用环拍照片制作可以自由旋转的三维网页，给镜头安排一条路线，再导出短片。模型、运镜和编辑器都能装进同一个 HTML，断网也能打开。

[打开高斯运镜台](https://ray-huan.github.io/Spinloom/splat.html) · [制作全景漫游](https://ray-huan.github.io/Spinloom/tour.html) · [逛微缩校园](https://ray-huan.github.io/Spinloom/campus.html) · [打开照片工作台](https://ray-huan.github.io/Spinloom/) · [下载离线版](https://github.com/Ray-Huan/Spinloom/releases/latest) · [English](README.en.md)

[![余晖海岬的灯塔、栈桥和帆船，点击进入高斯运镜台](docs/splat.png)](https://ray-huan.github.io/Spinloom/splat.html)

打开「余晖海岬」后按空格，镜头会从海面推向灯塔。想绕着塔顶飞一圈，双击灯室，把滚轮向前推，再选「编辑运镜 → 生成环绕」。也可以直接[下载 14 秒的 1080p 样片](https://github.com/Ray-Huan/Spinloom/releases/download/v0.2.0/Cape-Ember.mp4)。

## 从照片或扫描开始

- **只有照片时**，在[照片工作台](https://ray-huan.github.io/Spinloom/)生成三维模型，选「导出 → 运镜工程」。打开下载的 HTML，就有一圈可改的镜头。工作台从贴图网格表面采样出定向高斯点，形状精度受原轮廓模型限制。
- **已有模型时**，把 `.splat` 或 `.ply` 拖进[高斯运镜台](https://ray-huan.github.io/Spinloom/splat.html)。若物体倒置，在「场景」里改向上轴。用右键拖动平移，双指平移或缩放，双击物体改变焦点。
- **自己排镜头时**，取景后插入机位，或选中编号再更新构图。可调整顺序、视野、景深和总时长，最多 24 个机位、2 至 60 秒。选横屏、竖屏或方形检查画幅。循环播放会自动把末尾接回起点。

导出 **HTML** 可继续编辑，**PNG** 保存无界面的画面，**.splat** 只保留固定颜色的模型。短片以每秒 24 帧渲染，不含音轨。浏览器支持 H.264 编码时优先输出 MP4，否则会尝试 WebM。没有可用编码器时仍能保存网页和图片。场景和编辑不会自动上传或跨标签页保存。

运镜台需要 WebGL 2 和 Web Worker。支持 32 字节记录的 `.splat`、小端二进制 3DGS PLY（零至三阶球谐）、SuperSplat 压缩 PLY 和 RGB 点云 PLY。上限为 100 万点、384 MiB，实际容量还受设备内存和纹理尺寸限制。网页保留量化后的球谐颜色。普通点云用估算半径预览。ASCII PLY 需先转换。

「余晖海岬」是[程序生成的微缩场景](scripts/make_headland.py)，含 182,760 个高斯点。海面、倒影和天空由独立背景绘制，导入其他场景时默认关闭。浏览器可以查看训练好的 3DGS，照片工作台本身不执行神经场训练。

## 走进一座微缩校园

[![微缩校园中的钟楼图书馆和天文台，点击打开交互场景](docs/campus.png)](https://ray-huan.github.io/Spinloom/campus.html)

**试着从图书馆门口走到天文台。** 选「漫游」，按 WASD 移动，拖动鼠标环顾。手机上按住方向按钮即可。退出漫游后，点一栋楼，在「渲染图对照」里点原图，看看重建保留了哪些细节。切到点云还能看到檐口、窗框和屋顶是怎么拼起来的。

这座校园是虚构的。两栋楼各用 68 张原创 Blender 渲染图重新计算机位、深度和表面。网页显示的是由图像重建的 69,748 个三角面。道路、树和灯由独立地图图层提供。另有一组 [228 张真实校园照片的实验记录](scene/README.md#教堂山校区实拍记录)。

## 选一种拍法

| 你手里的素材 | 从哪里开始 | 可以得到什么 |
| --- | --- | --- |
| 高斯模型或彩色 PLY 点云 | [高斯运镜台](https://ray-huan.github.io/Spinloom/splat.html) | 可编辑网页、短片、截图、固定颜色模型 |
| 已拼接的 2∶1 球面全景图 | [全景编辑器](https://ray-huan.github.io/Spinloom/tour.html) | 带跳转热点的离线漫游页 |
| 2 至 72 张有序照片 | 浏览器工作台 | 可拖动或自动播放的照片环视页 |
| 4 至 72 张等角度环拍照片，或一段完整旋转视频 | 浏览器工作台 | 贴图网格、GLB、离线三维展示页、运镜工程 |
| 走动拍摄的楼体照片，画面之间有重叠 | [本地实景重建](scene/README.md) | 机位、点云、贴图网格和可组合的三维场景 |

## 把几个房间连成一次漫游

打开[潮汐展馆](https://ray-huan.github.io/Spinloom/tour.html)，点击圆形热点切换位置。这个虚构展馆由 [Blender 脚本](scripts/render_gallery.py) 生成。

导入自己的球面全景图（最大 8192 × 4096），将画面中心对准门口，选择目的地并添加热点。要从另一侧返回，请在目的地添加反向热点。导出单个 HTML 文件即可离线浏览，也可以重新导入继续编辑。图片在浏览器本地处理，分享前请检查画面和标题里是否包含隐私信息。

## 给手边的小物件做个三维网页

[![照片工作台中的相机样例，点击打开工作台](docs/studio.png)](https://ray-huan.github.io/Spinloom/)

1. 固定相机，让物体在纯色背景前转一圈。均匀拍 12 至 36 张，或录一段匀速视频。按文件名排列，末尾不用再放第一张。
2. 把文件拖进工作台。视频可以截取完整的一圈，再等间隔取帧。点「轮廓」检查抠图，用画笔补回主体或擦掉背景。
3. 设好旋转方向和拍摄俯角，点「生成三维模型」。点击「轮廓重合」可以直接找出偏差最大的视角。
4. 导出 GLB 到 Blender，或把整个展示页存成 HTML 发给朋友。想保留材质反射和所有原始拍摄角度时，选「照片环视页」。

工作台直接在浏览器中运行。图片、视频与模型在本机处理，无需账户或 API 密钥。内置相机样例由 24 张渲染图现场重建。建模需要支持 Web Workers 和 OffscreenCanvas 的现代浏览器，三维预览需要 WebGL。

轮廓建模把各个方向上可能属于物体的区域相交，再从照片投射纹理。它很适合外形清楚的摆件。看不到的凹槽、透明部件和底面可能失真。页面上的重合率只衡量投影轮廓与抠图的一致程度。反光物体可以直接分享照片环视页。

细柱或把手被切断时，先点「轮廓重合」找出偏差最大的照片，补回误删的前景。也可以在「高级」里勾选「允许每个位置有一个视角略微偏移」，重新生成并从侧面检查。容差太低时，背景也可能被保留。

## 用自己的建筑照片

同一栋楼的照片要有视差和重叠。先按 [实景流程](scene/README.md) 安装 COLMAP 4.2.1 与 Python 依赖。以下命令从不同的输出目录分别做稀疏检查和完整重建。

```sh
npm ci
npm run build
python -m pip install -r scene/requirements.txt
python scene/reconstruct.py photos/library out/check --sparse --lang zh
python scene/reconstruct.py photos/library out/library --lang zh
```

仅 CPU 可以检查机位和稀疏点云。完整重建使用 CUDA。打开输出目录里的 `index.html` 查看结果。不同楼的模型没有共同尺度时，需要用控制点对齐。漫游还需要地面范围、起点和建筑边界。详见 [多楼组合与漫游](scene/README.md#放进同一个校园)。

## 本地开发

可以直接打开 [运镜台](docs/splat.html)、[工作台](docs/index.html)、[全景编辑器](docs/tour.html) 和 [微缩校园](docs/campus.html) 的离线文件。开发使用 Node.js 20 或更高版本。

```sh
npm ci
npm run check
python tests/test_scene.py
python -m pip install playwright av numpy
python -m playwright install chromium
python tests/browser.py
python tests/splat.py
python tests/tour.py
python tests/campus.py docs/campus.html
```

`npm run check` 重建工作台、运镜台、全景编辑器、播放器与场景模板，然后运行几何和交互逻辑测试。安装 Chrome 后还可以执行 `python tests/splat.py --channel chrome` 测试本机编码器。`python scripts/make_headland.py out/headland.splat` 使用 NumPy 和 SciPy 重做灯塔模型。实景测试需要 `scene/requirements.txt`。已发布的微缩校园单独生成，步骤见 [重做微缩校园](scene/README.md#重做微缩校园)。原始相机样例由 [Blender 脚本](scripts/render_sample.py) 生成。

工作台源码位于 [src](src)，几何内核在 [src/core](src/core)，建筑处理与场景打包在 [scene](scene)。实际照片、工作目录和中间文件请保存在仓库外或已忽略的 `out/` 下。

## 许可

本仓库代码与原创样例使用 [MIT 许可](LICENSE)。场景查看器包含 [Three.js](https://github.com/mrdoob/three.js)，其许可文本随生成的 HTML 一同保留。视频封装使用 [Mediabunny](https://github.com/Vanilagy/mediabunny)（MPL-2.0），相关 HTML 包含许可和对应版本的源码链接。[COLMAP](https://colmap.github.io/) 需要单独安装。导出文件可能包含可识别的环境、贴图和参考图，分享前请检查内容及素材授权。
