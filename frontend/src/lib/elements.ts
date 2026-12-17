/**
 * 元素周期表数据：全 118 格布局（标准 18 列 + 镧/锕系下置两行），
 * QD 相关元素附专家字段（角色/前驱体/电负性/离子半径/体相材料参数）。
 * 非主线元素只给符号与原子序数，详情明确标“非量子点主线”，不编数据。
 */
export type ElCategory = "cation" | "anion" | "ligand" | "dopant" | "matrix" | "other";

export interface ElInfo {
  z: number; sym: string; zh: string; en?: string;
  mass?: number; eneg?: number | null; ox?: string; radiusPm?: number | null;
  role?: string; compounds?: string; note?: string; safety?: string;
  bulk?: { compound: string; gapEv: number; latticeA: number; structure: string };
  /** 本地论文检索关键词（查全文库用） */
  search?: string;
  /** 对应材料速查卡的化合物名（material_info） */
  material?: string;
  /** 对应配体速查名（结构页 3D 预设） */
  ligand?: string;
}

export const CATEGORY_LABEL: Record<ElCategory, string> = {
  cation: "芯材阳离子", anion: "芯材阴离子", ligand: "配体/骨架杂原子",
  dopant: "掺杂元素", matrix: "基体/氧化物", other: "其他元素",
};
export const CATEGORY_CLS: Record<ElCategory, string> = {
  cation: "bg-indigo-100 text-indigo-900",
  anion: "bg-emerald-100 text-emerald-900",
  ligand: "bg-amber-100 text-amber-900",
  dopant: "bg-rose-100 text-rose-900",
  matrix: "bg-cyan-100 text-cyan-900",
  other: "bg-slate-100 text-slate-500",
};

/** 118 个元素符号（按原子序数）。 */
const SYMBOLS = ("H He Li Be B C N O F Ne Na Mg Al Si P S Cl Ar K Ca Sc Ti V Cr Mn Fe Co Ni Cu Zn Ga Ge As Se Br Kr "
  + "Rb Sr Y Zr Nb Mo Tc Ru Rh Pd Ag Cd In Sn Sb Te I Xe Cs Ba La Ce Pr Nd Pm Sm Eu Gd Tb Dy Ho Er Tm Yb Lu "
  + "Hf Ta W Re Os Ir Pt Au Hg Tl Pb Bi Po At Rn Fr Ra Ac Th Pa U Np Pu Am Cm Bk Cf Es Fm Md No Lr "
  + "Rf Db Sg Bh Hs Mt Ds Rg Cn Nh Fl Mc Lv Ts Og").split(" ");

/** 标准布局：返回 [行, 列]，行 1-7 主表，8=镧系，9=锕系（行内列对齐主表 3-17）。 */
export function elementPos(z: number): [number, number] {
  if (z === 1) return [1, 1];
  if (z === 2) return [1, 18];
  if (z <= 10) return [2, z <= 4 ? z - 2 : z + 8];            // Li Be(1,2) B..Ne(13-18)
  if (z <= 18) return [3, z <= 12 ? z - 10 : z];               // Na Mg(1,2) Al..Ar(13-18)
  if (z <= 36) return [4, z - 18];
  if (z <= 54) return [5, z - 36];
  if (z <= 56) return [6, z - 54];
  if (z <= 71) return [8, z - 57 + 3];                        // 镧系下置
  if (z <= 86) return [6, z - 71 + 3];                        // Hf..Rn(4-18)
  if (z <= 88) return [7, z - 86];
  if (z <= 103) return [9, z - 89 + 3];                       // 锕系下置
  return [7, z - 103 + 3];                                    // Rf..Og(4-18)
}

export const ALL_ELEMENTS: { z: number; sym: string; row: number; col: number }[] =
  SYMBOLS.map((sym, i) => ({ z: i + 1, sym, row: elementPos(i + 1)[0], col: elementPos(i + 1)[1] }));

/** QD 相关元素详解（其余元素只显示符号/序数）。半径为 Shannon 六配位离子半径（pm），无离子语境填 null。 */
export const CURATED: Record<string, ElInfo> = {
  H: { z: 1, sym: "H", zh: "氢", mass: 1.008, eneg: 2.20, ox: "+1（共价）", radiusPm: null,
    role: "配体烷基链与溶剂骨架原子；OOD/ODE 类溶剂的主体元素", compounds: "油酸(OA)、油胺(OAm)、ODE、TOP/TOPO 的烃链",
    note: "本身不决定头基结合；链长与不饱和度才影响空间位阻与基体相容性。", search: "oleic acid ligand chain colloidal" },
  C: { z: 6, sym: "C", zh: "碳", mass: 12.01, eneg: 2.55, ox: "+4/−4（共价）", radiusPm: null,
    role: "配体烷基链、COC/PMMA 基体骨架", compounds: "OA(C18)、ODPA、COC 环烯烃共聚物",
    note: "长烷基链利于非极性基体分散；链长≠结合强度，强度看头基。", search: "oleic acid chain length COC film" },
  N: { z: 7, sym: "N", zh: "氮", mass: 14.01, eneg: 3.04, ox: "−3（胺）", radiusPm: null,
    role: "L 型配体头基（胺类）：油胺 OAm/OLA、DDAB 的铵头", compounds: "油胺 OAm、十四烷基三甲基溴化铵(DDAB)",
    note: "胺类动态结合、易脱附（手册已述）；加热/极性变化下表面覆盖快速下降。CsPbBr3 中胺还有质子化平衡问题。",
    search: "oleylamine ligand exchange CdSe", ligand: "OAm" },
  O: { z: 8, sym: "O", zh: "氧", mass: 16.00, eneg: 3.44, ox: "−2", radiusPm: 140,
    role: "X 型配体头基（羧酸根/膦酸根氧）：OA、磷酸/膦酸类锚定基；氧化物壳层元素", compounds: "油酸根、ODPA(膦酸)、CdO 前驱体、SiO₂ 壳",
    note: "羧酸根与表面 Cd 位点配位是 CdSe 最常用锚定；过量 OA 驱动自交换平衡。氧化过深生成氧化层会淬灭发光。",
    search: "oleate carboxylate binding CdSe surface", ligand: "OA" },
  F: { z: 9, sym: "F", zh: "氟", mass: 19.00, eneg: 3.98, ox: "−1", radiusPm: 133,
    role: "卤素配体（X 型弱配位/表面钝化）；InP 合成中 HF 蚀刻的刻蚀剂元素", compounds: "HF（InP 的刻蚀）、氟化配体处理", safety: "HF 强腐蚀，操作须按单位规程与个体防护执行",
    note: "InP 路线的 HF 步骤去除表面氧化层、提升 PLQY，但残留 F 会腐蚀壳层，须充分洗涤。", search: "InP HF etching ZnS shell quantum yield" },
  Na: { z: 11, sym: "Na", zh: "钠", mass: 22.99, eneg: 0.93, ox: "+1", radiusPm: 102,
    role: "前驱体盐的伴随阳离子（硒化钠等）", compounds: "Na₂Se、钠盐相转移剂",
    note: "多为合成副产物离子；残留钠污染表面会降低胶体稳定性，纯化时需去除。", search: "sodium precursor CdSe synthesis" },
  Al: { z: 13, sym: "Al", zh: "铝", mass: 26.98, eneg: 1.61, ox: "+3", radiusPm: 54,
    role: "III 族小半径阳离子：Al 掺杂/合金化、氧化铝壳层前驱", compounds: "Al 掺杂 CdSe、Al₂O₃ 包覆",
    note: "半径远小于 Cd²⁺，替位掺杂引入晶格畸变；更多用作氧化物钝化层而非芯材组分。", search: "Al doped CdSe quantum dot" },
  Si: { z: 14, sym: "Si", zh: "硅", mass: 28.09, eneg: 1.90, ox: "+4", radiusPm: 40,
    role: "二氧化硅壳层（TEOS 水解）、PDMS 硅橡胶基体主元素", compounds: "SiO₂ 包覆 QD、PDMS 基体、硅烷偶联剂",
    note: "SiO₂ 壳厚会屏蔽 FRET/电荷转移但提升耐溶剂性；PDMS 透氧高，老化速率与丙烯酸类不同，不能直接类比。", search: "silica coated CdSe quantum dot PDMS" },
  P: { z: 15, sym: "P", zh: "磷", mass: 30.97, eneg: 2.19, ox: "−3（InP）/ +5（膦）", radiusPm: 212,
    role: "双重身份：InP 芯材阴离子（P³⁻）＋膦类配体头基（TOP/TOPO/膦酸）", compounds: "InP 核、TOP-Se 前驱体、TOPO 溶剂/配体、ODPA 膦酸配体",
    note: "看清语境：写 InP 时 P 是晶格阴离子；写 TOPO 时 P=O 是 L 型配体头基。混为一谈是常见错误。",
    bulk: { compound: "InP", gapEv: 1.34, latticeA: 5.87, structure: "闪锌矿" },
    search: "InP quantum dot TOP phosphine synthesis", ligand: "TOPO" },
  S: { z: 16, sym: "S", zh: "硫", mass: 32.06, eneg: 2.58, ox: "−2", radiusPm: 184,
    role: "硫化物芯/壳阴离子（CdS、ZnS）；强结合硫醇配体头基（DDT）", compounds: "CdS、ZnS 壳、十二硫醇(DDT)、硫脲前驱体",
    note: "S²⁻ 的硫醇形式结合强但常引入空穴陷阱、掉 PLQY；ZnS 壳与 CdSe 晶格失配约 11%，厚壳易开裂出陷阱。",
    bulk: { compound: "ZnS", gapEv: 3.6, latticeA: 5.41, structure: "闪锌矿" },
    search: "ZnS shell CdSe strain PLQY", ligand: "DDT" },
  Cl: { z: 17, sym: "Cl", zh: "氯", mass: 35.45, eneg: 3.16, ox: "−1", radiusPm: 181,
    role: "钙钛矿三卤素之一（CsPbCl₃ 蓝光）、表面卤素钝化", compounds: "CsPbCl₃、氯盐钝化处理",
    note: "Cl 把 CsPbX₃ 带隙推到蓝紫（~3.0 eV）；与 Br/I 混卤会发生相分离风险，色纯度需验证。", search: "CsPbCl3 quantum dot halide" },
  K: { z: 19, sym: "K", zh: "钾", mass: 39.10, eneg: 0.82, ox: "+1", radiusPm: 138,
    role: "前驱体盐伴随阳离子；钙钛矿 A 位少量掺杂探索", compounds: "钾盐前驱体、K 掺杂钙钛矿",
    note: "半径大于 Cs⁺ 柠檬位容限，金兹堡-托勒（tolerance）因子会超限，多为表面/晶界存在相。", search: "potassium doped perovskite quantum dot" },
  Ti: { z: 22, sym: "Ti", zh: "钛", mass: 47.87, eneg: 1.54, ox: "+4", radiusPm: 61,
    role: "TiO₂ 氧化物基体/壳层对照（光催化活性高，慎用）", compounds: "TiO₂ 复合、钛酸盐溶胶涂层",
    note: "TiO₂ 光生空穴可氧化有机配体与 QD 表面；做发光复合膜时优先惰性氧化物（SiO₂/Al₂O₃）。", search: "TiO2 quantum dot composite film" },
  Zr: { z: 40, sym: "Zr", zh: "锆", mass: 91.22, eneg: 1.33, ox: "+4", radiusPm: 72,
    role: "ZrO₂ 高折射氧化物壳层候选", compounds: "ZrO₂ 包覆、锆溶胶",
    note: "折射率高于 SiO₂，偶用于增透/封装层设计；QD 壳层应用证据少于 ZnS/SiO₂。", search: "ZrO2 coated quantum dot" },
  Mn: { z: 25, sym: "Mn", zh: "锰", mass: 54.94, eneg: 1.55, ox: "+2", radiusPm: 83,
    role: "掺杂发光中心：Mn²⁺ ⁴T₁→⁶A₁ 橙光发射（CdSe/ZnS:Mn）", compounds: "ZnSe:Mn、CdSe/ZnS:Mn 核壳掺杂",
    note: "掺杂位置（核内/壳内/表面）在不在决定能量转移效率与发射峰位；表面 Mn 易被洗脱。", search: "Mn doped ZnSe quantum dot orange emission" },
  Fe: { z: 26, sym: "Fe", zh: "铁", mass: 55.85, eneg: 1.83, ox: "+2/+3", radiusPm: 65,
    role: "杂质猝灭剂（痕量即可淬灭 PL）；磁性掺杂探索对象", compounds: "Fe 掺杂（多为负结果）、铁盐污染源",
    note: "Fe³⁺ 是已知的高效 PL 猝灭剂；合成用水与器皿引入痕量铁是批间差异的常见隐性变量。", search: "iron quenching CdSe photoluminescence" },
  Co: { z: 27, sym: "Co", zh: "钴", mass: 58.93, eneg: 1.88, ox: "+2", radiusPm: 75,
    role: "掺杂/猝灭对照；磁性量子点探索", compounds: "Co 掺杂 CdSe（文献量少）",
    note: "与 Mn 的 d⁵ 发光中心不同，Co²⁺ 多表现为宽吸收与猝灭通道；引用须看具体体系。", search: "cobalt doped CdSe quantum dot" },
  Ni: { z: 28, sym: "Ni", zh: "镍", mass: 58.69, eneg: 1.91, ox: "+2", radiusPm: 69,
    role: "同 Co：掺杂探索与猝灭对照，QD 主线应用少", compounds: "Ni 掺杂（证据有限）",
    note: "在 QD 体系中主要作为「杂质对照」价值：验证痕量过渡金属对 PLQY 的批间影响。", search: "nickel doped quantum dot photoluminescence" },
  Cu: { z: 29, sym: "Cu", zh: "铜", mass: 63.55, eneg: 1.90, ox: "+1/+2", radiusPm: 77,
    role: "掺杂发光（Cu⁺ 给体态宽发射）与阳离子交换剂；痕量强猝灭", compounds: "CdSe:Cu、InP:Cu、CuInS₂（I-III-VI₂）",
    note: "Cu⁺ 掺杂是宽谱 Stokes 位移发射的常用路线，但浓度窗口窄，过量即相分离生成 Cu₂S。", search: "Cu doped InP quantum dot broad emission" },
  Zn: { z: 30, sym: "Zn", zh: "锌", mass: 65.38, eneg: 1.65, ox: "+2", radiusPm: 74,
    role: "壳层阳离子（ZnS/ZnSe 宽带隙钝化壳）；半径与 Cd²⁺ 接近，最常用壳材", compounds: "CdSe/ZnS、ZnSe 核、ZnS 壳前驱（乙酸锌/油酸锌）",
    note: "CdSe/ZnS 晶格失配约 11%：薄壳钝化好、厚壳应力开裂反而掉 QY；CdSe/CdS 失配仅约 4% 更适合厚壳（见 Se 条）。",
    bulk: { compound: "ZnS", gapEv: 3.6, latticeA: 5.41, structure: "闪锌矿" },
    search: "CdSe ZnS core shell thickness PLQY strain" },
  Ga: { z: 31, sym: "Ga", zh: "镓", mass: 69.72, eneg: 1.81, ox: "+3", radiusPm: 62,
    role: "III 族阳离子：GaAs（红外/电子学）、GaN；QD 发光膜中应用少", compounds: "GaAs、InGaP",
    note: "胶体 QD 领域 Ga 主要出现在合金化探索；其前驱体价格与 InP 路线需权衡。", search: "GaAs colloidal quantum dot" },
  Ge: { z: 32, sym: "Ge", zh: "锗", mass: 72.63, eneg: 2.01, ox: "+4", radiusPm: 53,
    role: "IV 族纳米晶（近红外）与 Ge 合金化，QD 可见光主线外", compounds: "Ge QD、SiGe 合金",
    note: "间接带隙、吸收弱；可见光显示膜场景不考虑，红外探测另论。", search: "germanium quantum dot infrared" },
  As: { z: 33, sym: "As", zh: "砷", mass: 74.92, eneg: 2.18, ox: "−3/+3/+5", radiusPm: 58,
    role: "III-V 阴离子（GaAs/InAs）；剧毒元素", compounds: "InAs（短波红外 QD）、GaAs",
    note: "InAs QD 可达 SWIR，但 As 化合物毒性与管制远高于 InP 路线；显示膜主题不采纳。", safety: "砷化物剧毒，须按高毒物品规程管理", search: "InAs quantum dot short wave infrared" },
  Se: { z: 34, sym: "Se", zh: "硒", mass: 78.97, eneg: 2.55, ox: "−2", radiusPm: 198,
    role: "本项目绝对主角阴离子：CdSe 芯材（绿光 520–535 nm 即其限域发射）", compounds: "CdSe 核、TOP-Se 前驱体、硒脲、ZnSe 壳/核",
    note: "TOP-Se 活性随配体/溶剂差异大（手册 §热注入）；Brus 估径对参数敏感须 TEM/XRD 交叉核对。CdSe 芯材带隙 1.74 eV，粒径 2–5 nm 发射覆盖绿-红。",
    safety: "硒前驱体（TOP-Se）易燃有特殊气味，须通风橱操作",
    bulk: { compound: "CdSe", gapEv: 1.74, latticeA: 6.08, structure: "闪锌矿（纤锌矿 a=4.30, c=7.01 Å）" },
    material: "CdSe", search: "CdSe hot injection TOP-Se oleic acid synthesis" },
  Br: { z: 35, sym: "Br", zh: "溴", mass: 79.90, eneg: 2.96, ox: "−1", radiusPm: 196,
    role: "钙钛矿卤素（CsPbBr₃ 绿光 ~515–530 nm）与表面卤素钝化", compounds: "CsPbBr₃、PbBr₂ 前驱、溴盐钝化",
    note: "与 Cl/I 混卤可调带隙但有相分离与光致离子迁移；离子型配体结合动态、易脱落（见材料卡）。", search: "CsPbBr3 quantum dot green emission oleylamine" },
  Ag: { z: 47, sym: "Ag", zh: "银", mass: 107.87, eneg: 1.93, ox: "+1", radiusPm: 115,
    role: "阳离子交换/掺杂（Ag⁺ 置换 Cd²⁺ 出新发射峰）；I-III-VI₂ 组分（AgInS₂）", compounds: "CdSe:Ag 后掺杂、AgInS₂、AgInSe₂",
    note: "后合成阳离子交换引入 Ag 常伴随新峰与 PLQY 变化，须配对记录交换前后谱（手册要点）；过量 Ag 生成 Ag₂Se 相分离。", search: "Ag cation exchange CdSe doping emission" },
  Cd: { z: 48, sym: "Cd", zh: "镉", mass: 112.41, eneg: 1.69, ox: "+2", radiusPm: 95,
    role: "本项目绝对主角阳离子：CdSe/CdS 芯材与壳层组分", compounds: "CdO/油酸镉前驱体、CdSe 核、CdS 壳",
    note: "Cd²⁺ 半径 95 pm 与 Zn²⁺(74) 差 21%，核壳界面应变是厚壳掉 QY 的主因之一；同批成膜配对实验的主角批次号必须绑定 Cd 前驱体批号。",
    safety: "镉化合物致癌/肾毒性，废弃物按含镉危废处置，操作须按单位规程",
    bulk: { compound: "CdSe", gapEv: 1.74, latticeA: 6.08, structure: "闪锌矿（纤锌矿 a=4.30, c=7.01 Å）" },
    material: "CdSe", search: "CdSe synthesis cadmium oleate hot injection" },
  In: { z: 49, sym: "In", zh: "铟", mass: 114.82, eneg: 1.78, ox: "+3", radiusPm: 80,
    role: "无镉路线阳离子：InP 芯材（绿-红可调）", compounds: "InP 核、In/ZnSe/ZnS 多壳、InCl₃/In(acetate)₃ 前驱",
    note: "InP 带隙小（1.34 eV）靠强限域+厚壳到绿光；HF 蚀刻与 ZnSe 界面层是提 QY 的关键（见 F 条）。",
    bulk: { compound: "InP", gapEv: 1.34, latticeA: 5.87, structure: "闪锌矿" },
    material: "InP", search: "InP ZnSe ZnS multishell quantum dot quantum yield" },
  Sn: { z: 50, sym: "Sn", zh: "锡", mass: 118.71, eneg: 1.96, ox: "+2/+4", radiusPm: 118,
    role: "无铅钙钛矿 B 位（CsSnX₃）与 Sn 掺杂；Sn²⁺ 易氧化是痛点", compounds: "CsSnBr₃、Sn 掺杂钙钛矿",
    note: "Sn²⁺→Sn⁴⁺ 氧化会产生空穴掺杂与缺陷，稳定性远逊 Pb 基；引用其高 QY 时须看测试气氛与时效。", search: "CsSnBr3 perovskite quantum dot stability" },
  Sb: { z: 51, sym: "Sb", zh: "锑", mass: 121.76, eneg: 2.05, ox: "+3", radiusPm: null,
    role: "III-V（InSb/GaSb 红外）与双钙钛矿 A2B⁺B³⁺X₆ 探索", compounds: "Cs₂AgInCl₆ 双钙钛矿（Sb 替代 Pb 路线）",
    note: "无铅双钙钛矿是 Pb 替代候选，但多为间接/自陷激子宽发射，色纯度与绿光膜主题匹配度低。", search: "double perovskite Cs2AgInCl6 antimony" },
  Te: { z: 52, sym: "Te", zh: "碲", mass: 127.60, eneg: 2.10, ox: "−2", radiusPm: 221,
    role: "CdTe 芯材阴离子（红-近红外）；晶格大于 CdSe，常用于合金 CdSeTe 调红光", compounds: "CdTe 核、CdSeTe 合金、TOP-Te 前驱",
    note: "CdSeTe 合金可把发射红移且保持窄线宽，但 Te 前驱体合成与纯化成本高、批次敏感。", safety: "碲化合物有毒，TOP-Te 同 Se 前驱体规范",
    bulk: { compound: "CdTe", gapEv: 1.5, latticeA: 6.48, structure: "闪锌矿" },
    search: "CdSeTe alloy quantum dot red emission" },
  I: { z: 53, sym: "I", zh: "碘", mass: 126.90, eneg: 2.66, ox: "−1", radiusPm: 220,
    role: "钙钛矿卤素（CsPbI₃ 红光 ~630–690 nm）", compounds: "CsPbI₃、PbI₂ 前驱、碘盐",
    note: "α 相 CsPbI₃ 热力学不稳定、易转黄相（δ）；红光 QD 膜须核对相纯度与时效，不能只看初始峰位。", search: "CsPbI3 red quantum dot phase stability" },
  Cs: { z: 55, sym: "Cs", zh: "铯", mass: 132.91, eneg: 0.79, ox: "+1", radiusPm: 167,
    role: "全无机钙钛矿 A 位阳离子（CsPbX₃）", compounds: "CsPbBr₃、CsPbI₃、碳酸铯/油酸铯前驱",
    note: "A 位尺寸决定钙钛矿容忍因子；Cs 版热稳定性优于 MA/FA，但离子型配体动态脱附仍是膜内稳定性短板。", search: "CsPbBr3 synthesis cesium oleate" },
  Eu: { z: 63, sym: "Eu", zh: "铕", mass: 151.96, eneg: null, ox: "+3", radiusPm: 95,
    role: "稀土掺杂发光（Eu³⁺ 红线 612 nm）与双钙钛矿掺杂探索", compounds: "Eu 掺杂 CdSe（少）、稀土掺杂钙钛矿",
    note: "稀土 4f 线状发射窄，但吸收截面小、需敏化剂；浓度猝灭窗口窄。与本项目绿光主线为对照价值。", search: "europium doped quantum dot red emission" },
  Tb: { z: 65, sym: "Tb", zh: "铽", mass: 158.93, eneg: null, ox: "+3", radiusPm: 92,
    role: "稀土绿光线状发射（⁵D₄→⁷F₅, 545 nm）", compounds: "Tb 掺杂纳米晶（探索）",
    note: "545 nm 线状绿光本身可作色转换对照，但亮度与吸收匹配弱于 CdSe 连续带边发射。", search: "terbium doped nanocrystal green emission" },
  Yb: { z: 70, sym: "Yb", zh: "镱", mass: 173.05, eneg: null, ox: "+3", radiusPm: 87,
    role: "近红外掺杂（Yb³⁺ ~980 nm）与量子切割探索", compounds: "Yb 掺杂钙钛矿/氟化物（红外向）",
    note: "与可见光显示膜主题基本无关，此处保留作元素全景完整性。", search: "ytterbium doped nanocrystal near infrared" },
  Er: { z: 68, sym: "Er", zh: "铒", mass: 167.26, eneg: null, ox: "+3", radiusPm: 89,
    role: "近红外掺杂（Er³⁺ 1.5 μm）", compounds: "Er 掺杂纳米晶（红外向）",
    note: "同 Yb：光纤放大器领域熟悉，可见光 QD 膜不采纳。", search: "erbium doped nanocrystal 1.5 micron" },
  Au: { z: 79, sym: "Au", zh: "金", mass: 196.97, eneg: 2.54, ox: "+1/+3", radiusPm: 85,
    role: "等离激元复合（金纳米粒与 QD 偶合增强/猝灭）", compounds: "Au-QD 复合结构、Au 纳米粒间距调控",
    note: "近场增强与非辐射能量转移随间距反转，<5 nm 多猝灭；引用增强结论必须看间距与取向统计。", search: "gold nanoparticle quantum dot plasmon enhancement quenching" },
  Hg: { z: 80, sym: "Hg", zh: "汞", mass: 200.59, eneg: 2.00, ox: "+2", radiusPm: 102,
    role: "HgTe/HgSe 红外窄带隙（仅红外探测语境）", compounds: "HgTe QD（2–5 μm 吸收）",
    note: "带隙可调至中红外，但汞毒性与管制使显示膜主题完全不适用，仅作周期表完整性。", safety: "汞化合物高毒，严格管制", search: "HgTe quantum dot infrared detector" },
  Pb: { z: 82, sym: "Pb", zh: "铅", mass: 207.2, eneg: 2.33, ox: "+2", radiusPm: 119,
    role: "钙钛矿 B 位主角（CsPbX₃ 高色纯度绿光标杆）与 PbS 红外 QD", compounds: "CsPbBr₃、PbS、PbSe",
    note: "PbS 带隙 0.41 eV 是红外标杆；CsPbBr₃ 绿光 FWHM 可 <20 nm 但含铅与离子迁移是产业化门槛，须与 CdSe 路线分开评价。",
    safety: "铅化合物有毒，废弃按含铅危废处置",
    bulk: { compound: "CsPbBr₃", gapEv: 2.3, latticeA: 5.87, structure: "钙钛矿（伪立方）" },
    material: "CsPbBr3", search: "CsPbBr3 quantum dot film stability lead" },
  Bi: { z: 83, sym: "Bi", zh: "铋", mass: 208.98, eneg: 2.02, ox: "+3", radiusPm: 103,
    role: "无铅双钙钛矿 B³⁺ 位候选（Cs₂AgBiBr₆）", compounds: "Cs₂AgBiBr₆ 双钙钛矿",
    note: "间接带隙黄光材料，发光效率与 CdSe 不在一个量级；作 Pb 替代路线对照存在。", search: "Cs2AgBiBr6 double perovskite" },
  B: { z: 5, sym: "B", zh: "硼", mass: 10.81, eneg: 2.04, ox: "+3", radiusPm: 27,
    role: "硼烷/硼酸盐前驱与配体修饰（边缘相关）", compounds: "硼酸酯配体（探索）、BN 包覆（少）",
    note: "QD 主线中 B 多出现在前驱体化学的边缘环节，无独立材料卡价值。", search: "boron doped CdSe quantum dot" },
  Ce: { z: 58, sym: "Ce", zh: "铈", mass: 140.12, eneg: 1.12, ox: "+3/+4", radiusPm: 101,
    role: "稀土 Ce³⁺ 5d-4f 快发射（紫外/蓝光闪烁体向）", compounds: "Ce 掺杂纳米晶（闪烁体语境）",
    note: "快衰减是闪烁体卖点，与稳态发光膜主题弱相关。", search: "cerium doped nanocrystal scintillator" },
};

export function categoryOf(sym: string): ElCategory {
  const c = CURATED[sym];
  if (c) {
    if (["Mn", "Eu", "Tb", "Yb", "Er", "Ce"].includes(sym)) return "dopant";
    if (["Ti", "Zr", "Si"].includes(sym)) return "matrix";
    if (["H", "C", "N", "O"].includes(sym)) return "ligand";
    const anion = ["Se", "S", "Te", "P", "Br", "I", "Cl", "F"];
    return anion.includes(sym) ? "anion" : "cation";
  }
  return "other";
}

export function isCurated(sym: string): boolean {
  return sym in CURATED;
}

/** 搜索/筛选：符号优先，其次中文名、英文名、角色关键词。 */
export function findElement(q: string): string | null {
  const t = (q || "").trim().toLowerCase();
  if (!t) return null;
  const bySym = ALL_ELEMENTS.find((e) => e.sym.toLowerCase() === t);
  if (bySym) return bySym.sym;
  // 中文名精确匹配优先（避免 Na 条目描述里的“硒化钠”抢先命中 Se 的搜索）
  const byZh = Object.values(CURATED).find((i) => i.zh === t);
  if (byZh) return byZh.sym;
  for (const info of Object.values(CURATED)) {
    if (info.zh.includes(t) || (info.en && info.en.toLowerCase().includes(t))
      || (info.role && info.role.includes(t)) || info.sym.toLowerCase().includes(t)) return info.sym;
  }
  return ALL_ELEMENTS.find((e) => e.sym.toLowerCase().startsWith(t))?.sym ?? null;
}
