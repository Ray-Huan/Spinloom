# 用实拍照片重建建筑

Spinloom 的建筑流程在本机运行。COLMAP 从重叠照片中求出机位和表面，Spinloom 将网格、贴图、点云和参考图装进一个离线网页。可以先用 CPU 检查照片能否连成一组，再决定是否值得跑完整重建。

[在线预览微缩校园](https://ray-huan.github.io/Spinloom/campus.html) · [重做这组演示](#重做微缩校园) · [实拍记录](#教堂山校区实拍记录)

## 拍摄

先试一栋楼。沿建筑外侧走一圈，每隔几步拍一张，让相邻照片约有三分之二的内容重叠。转角处保留前后两面墙，换一条高低不同的路线再拍一圈。尽量固定焦距、曝光和手机方向。站在同一个位置转动手机很难恢复深度。

别只拍重复的窗户。门牌、墙角、檐口和周围固定物能帮助匹配。玻璃、树叶、移动的人都会留下误差。地面照片看不到的屋顶通常会开洞。要连起两栋楼，另拍一条从第一栋走到第二栋的连续路线。有条件时在两栋楼之间记录几个可辨认的控制点。

## 安装

从仓库根目录运行。实测环境为 Python 3.11、Node.js 22、COLMAP 4.2.1。先按 [COLMAP 安装说明](https://colmap.github.io/install.html) 安装命令行程序。完整流程需要带 CUDA 的构建和兼容的 NVIDIA 显卡。Python 包 `pycolmap` 用来读写重建结果。

```sh
npm ci
npm run build
python -m venv .venv
```

Windows PowerShell 运行 `.\.venv\Scripts\Activate.ps1`，macOS 或 Linux 运行 `source .venv/bin/activate`。激活后运行以下命令。

```sh
python -m pip install -r scene/requirements.txt
colmap -h
python scene/reconstruct.py --help
```

程序名不在 PATH 中时，在重建命令末尾加 `--colmap "D:/tools/colmap/bin/colmap.exe"`，路径换成实际安装位置。Windows 压缩包请保留原目录结构，将其中的 bin、lib 目录加入当前终端的 PATH。遇到 Qt 平台插件错误时，将 QT_PLUGIN_PATH 指向该安装包的 plugins 目录。

## 从一个文件夹开始

把原图放在 `photos/library`，只放这一栋楼的数据。支持 JPG、PNG、BMP 和 TIFF。默认同一文件夹共用相机内参。更换焦距或设备时分子目录存放，或使用 `--per-photo`。输出目录与原图分开，第一次使用时应为空。

```sh
python scene/reconstruct.py photos/library out/check --sparse --lang zh
python scene/reconstruct.py photos/library out/library --title 图书馆 --lang zh
```

第一条只生成稀疏点云、相机和参考图，适合先检查覆盖。第二条独立运行全部步骤。直接打开对应目录下的 `index.html`。完整流程还会写入 `index.glb`，可以在 Blender 打开，也能从页面顶部下载。网页里切到点云可检查分布，选中建筑后可点击参考图回到估算机位。视口比例和相机横滚会影响画面对照。

| 参数 | 用法 |
| --- | --- |
| `--max-size 1152` | 稠密重建的图片长边上限，单位为像素。范围 480 至 8192。 |
| `--faces 60000` | 简化时的目标三角面数。实际数量受网格和退化面清理影响。 |
| `--resume` | 复用完成的步骤，重新生成 scene.json 和输出。输入内容、质量参数或处理模式不能变化。 |
| `--sparse` | 仅用 CPU 做特征匹配和稀疏重建，不生成表面。 |
| `--lang zh` | 使用中文界面。默认英文。 |

终端显示配准张数、连通分组和平均重投影误差。程序只打包配准照片最多的一组，其他组保留在 `poses/`。如果楼体只剩一个角，先看是否有大量照片没能注册，再查看对应步骤的 `.log`。照片很多时两两匹配耗时会快速上升。建议先验证小范围，分楼重建。

模型初始朝向根据相机的水平轴估计，比例任意。重投影误差以像素计，无法说明建筑的实际尺寸误差。要在地图上摆放，需另做控制点配准。

## 放进同一个校园

生成每栋楼后，复制一份 `scene.json` 到输出的公共父目录。合并各自的 `blocks` 数组，把每个块的路径改为相对新 JSON 的路径。每一栋楼都需要自己的 `placement`。以下是字段示例，控制点仅演示文件格式。

```json
{
  "title": "北区",
  "lang": "zh",
  "blocks": [
    {
      "name": "图书馆",
      "workspace": "library/dense",
      "surface": "library/dense/wrap",
      "cloud": "library/dense/fused.ply",
      "maxPoints": 90000,
      "placement": {
        "controls": [
          {"photo": [0, 0, 0], "world": [15, 10, 0]},
          {"photo": [3, 0, 0], "world": [21, 10, 0]},
          {"photo": [0, 2, 0], "world": [15, 14, 0]},
          {"photo": [1, 1, 4], "world": [17, 12, 8]}
        ],
        "maxControlError": 0.3
      }
    }
  ]
}
```

`photo` 是未经 Spinloom 变换的 COLMAP 三维坐标，可以从原始 PLY 读出。不要填二维像素。`world` 是同一实体点在校园局部坐标系中的东、北、高。建议使用米，以校园内的固定点作原点。不要直接填经纬度。至少三对不共线的点，建议四对以上，另留独立点做检查。程序拟合统一缩放、旋转与平移，打印残差，超过 `maxControlError` 时中止。也可以直接给 `matrix`、`scale`、`translate`，转换关系为 `world = scale * matrix @ photo + translate`。

```sh
python scene/pack.py out/campus.json out/campus.html
```

- `surface` 是包含 COLMAP `mesh.ply` 和 `texture.png` 的目录。可保留自动生成的 `colors` 路径，对没有可见照片的三角面使用同一网格的顶点色。独立 GLB 的坐标为 X 向东、Y 向上、Z 向南。
- `cloud` 需要带 RGB 的 PLY。点云显示预算默认为每栋楼 90,000 点。点云和贴图至少提供一项，仅点云的项目只输出 HTML。
- `workspace` 指向 COLMAP 去畸变工作目录，包含 `sparse` 和 `images`。可选 `references` 是已配准照片的相对文件名数组，默认不放参考图。自动重建命令会选至多 6 张。
- `map` 可指向校园环境 JSON。道路、地块、树和路灯均使用局部平面坐标，见 [示例中的 courtyard 函数](miniature.py)。`estimate` 仅用于单独显示人工估算的补面。两类数据都不会混进照片重建 GLB。
- 提供 `map` 和 `walk` 后可以地面漫游。`walk.start` 与 `walk.towards` 是起点与朝向的平面坐标，`height` 是视点高度，`rise` 是初始视线目标的高度差。`blocked` 为建筑边界多边形数组。按 WASD 或方向键移动，拖动环顾，Esc 返回。手机可使用左下角方向键。地面为水平面，边界只用于场景内避让。

配置文件会读取本机输入。只运行自己核对过的项目。分享 HTML 前请检查参考图、贴图和文字说明。发布别人的照片或衍生成果前请核对原始许可。不要公开整个重建目录。

## 重做微缩校园

演示使用两座原创的虚构建筑。每座楼用 Blender 分三圈拍摄，共 68 张图片。两组重建各自只读取图片，完成后才用已知的渲染机位把结果放进同一坐标系。每四个机位留出一个用于检查对齐。

用安装了 Blender 4.5 `bpy` 的 Python 环境渲染。可以为渲染单独建环境，有 OptiX 时可追加 `--gpu`。重建和打包使用前面安装好的环境。

```sh
python scripts/render_campus.py out/renders library
python scripts/render_campus.py out/renders observatory
python scene/reconstruct.py out/renders/library out/site/library --max-size 1024 --faces 40000
python scene/reconstruct.py out/renders/observatory out/site/observatory --max-size 1024 --faces 30000
python scene/miniature.py out/renders out/site out/campus.html
```

如果机位不齐或留出机位的最大偏差超过 0.5 个场景单位，最后一步会报错。查看分组和配准日志，避免将错误的比例写进场景。

## 教堂山校区实拍记录

在本地用 [COLMAP 公开数据集](https://colmap.github.io/datasets.html) 的原始照片试做了北卡罗来纳大学教堂山校区的一小段。Gerrard Hall 使用 100 张，South Building 使用 128 张。从图片重新提取特征和匹配，没有使用数据包附带的数据库或现成模型。

两组计算出了部分共同机位，但跨楼连接只有两个三维点。复核时同名机位位置差异很大，直接合并会放错楼。实验改用 [校园建筑轮廓](https://services3.arcgis.com/etdkuqptFELcwLXQ/arcgis/rest/services/UNC_Campus_footprints__ModifiedFor3D_/FeatureServer) 分别拟合位置、方向与比例。相机高度按照约 1.6 米估计，地面共用同一基准。环境参照了 [OpenStreetMap 贡献者的数据](https://www.openstreetmap.org/copyright)，树冠和路灯形状为示意。

| 建筑 | 深度融合点数 | 裁剪简化后的三角面数 |
| --- | ---: | ---: |
| Gerrard Hall | 1,415,906 | 41,990 |
| South Building | 2,371,385 | 57,988 |

实拍实验包含额外的建筑裁剪、轮廓拟合和估算屋面。通用命令默认保留拍摄范围内的可见环境。原图、实拍网格和学校地图未随仓库分发。
