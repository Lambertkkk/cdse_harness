QD-MatAgent 详细版 2.0，解压后进入 QD_Lab。Python 3.12，在独立环境运行。
python -m pip install -r requirements.txt
python agent.py 全部
python plot.py
python digitize.py
python lab.py
python -m unittest -v
基础版只用标准库时执行 python -m unittest test_agent -v。全部 18 项需要绘图依赖。示例光谱、膜数据、仿真返回值均为模拟值。真实文献 RIS 独立于合成实验数据，不能合并成实测结果。
agent.py 处理两个固定薄膜，输出 result.json、demo.sqlite，重跑覆盖演示结果。plot.py 直接读 PL.csv 与 film.csv，见 plot_notes.txt。observations.csv 仅为长表模板。
digitize.py 仅针对白底蓝色单曲线，配置见 calibration.json。输出覆盖 digitized，建议测试不同图时复制到新目录。lab.py 使用 design24.csv 和随包 RIS，输出到 runs 下的独立子目录。expected24 提供参考图、清单与数据库。可用 python lab.py 题录路径 单独指定 RIS，不要在本目录增加其他 RIS。仅提取基础字段，未经人工复核不能视为最终去重。
python local_llm.py 模型名 "比较两种膜的保持率" 需另行配置本地 Ollama 与适用模型。服务和权重不含在包内。没有连接外部数据库、实验设备或 COMSOL 许可证。本目录不应存放密钥。
