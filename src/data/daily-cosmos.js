/**
 * 第三颗星 · The Third Star — 每日全球天文电报 (Daily Cosmos Dispatch)
 * 精选全球权威天文观测纪实、年度真实天象与深空探索里程碑。
 * 作为云端 daily_cosmos 实时推送的零延迟本地兜底库，按北京时间 YYYY-MM-DD 精准匹配。
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.ThirdStarDailyCosmos = api;
  }
  if (typeof globalThis !== 'undefined') {
    globalThis.ThirdStarDailyCosmos = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : this), function () {
  'use strict';

  const MONTHS_EN = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

  function getBeijingDateParts(inputDate) {
    const d = inputDate instanceof Date ? inputDate : new Date();
    const utcMs = d.getTime() + d.getTimezoneOffset() * 60000;
    const bj = new Date(utcMs + 8 * 3600000);
    const year = bj.getFullYear();
    const month = bj.getMonth() + 1;
    const day = bj.getDate();
    const pad = (n) => (n < 10 ? '0' + n : '' + n);
    const dateKey = `${year}-${pad(month)}-${pad(day)}`;
    const mmdd = `${pad(month)}-${pad(day)}`;
    const dateLabel = `${MONTHS_EN[month - 1]} ${pad(day)}`;
    const startOfYear = new Date(year, 0, 0);
    const dayOfYear = Math.floor((new Date(year, month - 1, day) - startOfYear) / 86400000);
    return { year, month, day, dateKey, mmdd, dateLabel, dayOfYear };
  }

  // 固定日期锚定：年度真实天象 + 人类深空探索纪年
  const EXACT_DATE_MAP = {
    '01-03': {
      category: '今夜天象',
      headline: '象限仪座流星雨掠过寒冬子夜，拉开新年第一场星尘序幕。',
      source: '紫金山天文台',
      detail: '作为北半球三大流星雨之一，象限仪座流星雨的极大期极为短暂而明亮，辐射点位于牧夫座与天龙座交界处的寒冬高空。'
    },
    '01-04': {
      category: '今夜天象',
      headline: '地球今日行至轨道近日点，以全年最快速度掠过冬日暖阳。',
      source: 'IAU · 国际天文学联合会',
      detail: '此时地球距太阳约 1.471 亿公里，虽然北半球正值深冬，但我们的行星正以每秒约 30.29 公里的速度在轨道上疾驰。'
    },
    '02-14': {
      category: '宇宙纪年',
      headline: '1990 年的今天，旅行者 1 号在 60 亿公里外回望，地球只是一粒悬浮在阳光里的微尘。',
      source: 'NASA · Voyager 1',
      detail: '在卡尔·萨根的提议下，旅行者 1 号调转镜头拍下著名的《暗淡蓝点》，整个人类文明的历史都栖居在这颗不足一像素的淡蓝光点上。'
    },
    '03-20': {
      category: '今夜天象',
      headline: '春分时刻太阳直射赤道，南北半球今夜共享等长的星空。',
      source: '紫金山天文台',
      detail: '春分日太阳从正东方升起、正西方落下，白昼与黑夜几乎平分秋色，北半球的春季大三角正随夜幕缓缓升起。'
    },
    '04-10': {
      category: '宇宙纪年',
      headline: '人类首次凝视 5500 万光年外的黑洞阴影，爱因斯坦百年前的预言落入镜头。',
      source: 'EHT · 事件视界望远镜',
      detail: '2019 年 4 月 10 日，全球八座射电望远镜联动组成地球口径的虚拟望远镜，首次公布室女座 M87 星系中心超大质量黑洞的炽热光环。'
    },
    '04-22': {
      category: '今夜天象',
      headline: '天琴座流星雨今夜迎来极大，织女星畔有千年古彗星遗落的银屑。',
      source: 'IMO · 国际流星组织',
      detail: '天琴座流星雨是人类历史上记录最古老的流星雨之一，《春秋》早在两千六百年前便写下“夜中星陨如雨”的观测纪实。'
    },
    '04-24': {
      category: '宇宙纪年',
      headline: '哈勃望远镜于今日升入近地轨道，替人类推开深空色彩之窗。',
      source: 'NASA · ESA · Hubble',
      detail: '自 1990 年升空以来，哈勃在地球大气层之上凝望宇宙超过三十余载，拍下创生之柱与哈勃超深场，重塑了人类对星系演化的认知。'
    },
    '05-06': {
      category: '今夜天象',
      headline: '哈雷彗星遗留的尘埃今夜化作宝瓶座 η 流星雨，划破黎明前的海面。',
      source: '紫金山天文台',
      detail: '这群速度极快的流星体源自著名的哈雷彗星，在每年五月初清晨东方低空绽放细长而明亮的银色尾迹。'
    },
    '06-21': {
      category: '今夜天象',
      headline: '夏至将白昼推至极盛，北天银河在午夜正中缓缓铺展开来。',
      source: '紫金山天文台',
      detail: '夏至是一年中北半球白昼最长的一天，入夜后天鹅座、天琴座与天鹰座组成的夏季大三角高悬中天，银河最璀璨的银心段清晰可见。'
    },
    '07-12': {
      category: '宇宙纪年',
      headline: '韦伯望远镜公布首批全彩深空图像，一粒沙大小的夜空里藏着数千座星系。',
      source: 'NASA · JWST',
      detail: '2022 年 7 月 12 日，詹姆斯·韦伯空间望远镜向世界展示 SMACS 0723 星系团的引力透镜奇观，将人类视野推进至大爆炸后数亿年的宇宙黎明。'
    },
    '07-20': {
      category: '宇宙纪年',
      headline: '静海基地留下人类第一枚月面足印，荒凉的寂静从此有了回响。',
      source: 'NASA · Apollo 11',
      detail: '1969 年 7 月 20 日，阿波罗 11 号登月舱“鹰号”降落在月球静海，人类首次踏上地球之外的另一颗天体。'
    },
    '07-23': {
      category: '宇宙纪年',
      headline: '天问一号自文昌奔赴红色行星，开启中国首次火星环绕与巡视之旅。',
      source: 'CNSA · 中国国家航天局',
      detail: '2020 年 7 月 23 日，长征五号托举天问一号升空，一次性实现火星“绕、着、巡”三大跨越，祝融号在乌托邦平原留下中国印记。'
    },
    '08-12': {
      category: '今夜天象',
      headline: '英仙座流星雨迎来夏夜极大，数百颗银白流星正穿过银河拱桥。',
      source: '紫金山天文台',
      detail: '英仙座流星雨以稳定、明亮且多火流星闻名，源自斯威夫特-塔特尔彗星，是北半球夏夜最适合仰望的一场天幕盛宴。'
    },
    '09-22': {
      category: '今夜天象',
      headline: '秋分平分昼夜，仙后座的 W 形星冠在东北夜空渐次升起。',
      source: '紫金山天文台',
      detail: '秋分之后北半球夜色渐长，清澈的秋夜非常适合辨认仙后座与飞马座四边形，以及肉眼可见的仙女座大星系 M31。'
    },
    '09-25': {
      category: '宇宙纪年',
      headline: '五百米口径“中国天眼”在贵州喀斯特群山间落成，聆听深空脉冲星的节拍。',
      source: '中国国家天文台 · FAST',
      detail: '自 2016 年 9 月 25 日落成启用以来，FAST 已发现逾千颗新脉冲星，成为人类探索纳赫兹引力波与快速射电暴的巨耳。'
    },
    '10-21': {
      category: '今夜天象',
      headline: '猎户座流星雨在深秋子夜绽放，哈雷彗星的星尘再次与地球相逢。',
      source: 'IMO · 国际流星组织',
      detail: '每年十月下旬，地球第二次穿过哈雷彗星轨道尘埃带，流星自猎户座参宿四附近辐射而出，常伴随持久的余迹。'
    },
    '11-17': {
      category: '今夜天象',
      headline: '狮子座流星雨在初冬黎明前悄然滑落，速度高达每秒七十一公里。',
      source: '紫金山天文台',
      detail: '狮子座流星雨素有“流星雨之王”之称，虽然非爆发年份流量克制，但其极高的入大气速度常造就耀眼的青绿色火流星。'
    },
    '12-12': {
      category: '今夜天象',
      headline: '双子座流星雨渐入前奏，猎户座腰带三星正于今夜东方的深海夜空升起。',
      source: '紫金山天文台',
      detail: '每年十二月中旬是北半球冬夜星空的黄金观星季，双子座流星雨即将于两日后迎来极大，猎户座与冬季大三角也已完整升上东南天际。'
    },
    '12-13': {
      category: '今夜天象',
      headline: '双子座流星雨前夜已见零星火流星，冬夜最丰沛的星雨即将降临。',
      source: 'IMO · 国际流星组织',
      detail: '不同于多数源自彗星的流星雨，双子座流星雨的母体是近地小行星法厄同（3200 Phaethon），其尘埃颗粒更致密、流星体更明亮。'
    },
    '12-14': {
      category: '今夜天象',
      headline: '双子座流星雨今夜迎来极大，每小时约百颗星尘将掠过冬夜天顶。',
      source: '紫金山天文台',
      detail: '双子座流星雨是全年最稳定、最丰沛的流星雨之一，辐射点入夜即升起，几乎整夜可见，常出现色彩丰富的慢速明亮流星。'
    },
    '12-21': {
      category: '今夜天象',
      headline: '冬至迎来北半球最漫长的夜，也赐予观星者一整年最澄澈的苍穹。',
      source: '紫金山天文台',
      detail: '冬至日太阳直射南回归线，北半球夜幕最长。此时天狼星、参宿四与南河三组成的冬季大三角熠熠生辉，是全年亮星最密集的季节。'
    },
    '12-25': {
      category: '宇宙纪年',
      headline: '韦伯空间望远镜于今日驶向日地拉格朗日 L2 点，凝望宇宙第一缕星光。',
      source: 'NASA · ESA · CSA',
      detail: '2021 年 12 月 25 日，携带 18 面镀金铍镜的詹姆斯·韦伯空间望远镜发射升空，在距地球 150 万公里的深空里以红外之眼回溯时间起点。'
    }
  };

  // 全年精选深空观测与天文电报池（按年积日轮换，确保 365 天不空白、高格调、有出处）
  const COSMOS_POOL = [
    {
      category: '深空观测',
      headline: '韦伯望远镜在 130 亿光年外，捕捉到宇宙黎明第一批星系的微光。',
      source: 'NASA · JWST',
      detail: '借助极高的中红外灵敏度，韦伯望远镜不断刷新最遥远星系的红移纪录，让人类得以窥见大爆炸后不足三亿年时的初代星团。'
    },
    {
      category: '深空观测',
      headline: '欧几里得望远镜正绘制百亿年尺度的暗宇宙地图，勾勒看不见的引力骨架。',
      source: 'ESA · Euclid',
      detail: '欧洲空间局的欧几里得空间望远镜通过测量数十亿个星系的微弱引力透镜畸变，试图揭开占据宇宙 95% 成分的暗物质与暗能量之谜。'
    },
    {
      category: '深空观测',
      headline: '盖亚卫星已为近二十亿颗银河恒星测绘三维坐标，还原星海的古老迁徙。',
      source: 'ESA · Gaia',
      detail: '凭借微角秒级的天体测量精度，盖亚任务不仅绘出迄今最精确的银河系三维星图，还揭示了银河系曾与矮星系并合的星流遗迹。'
    },
    {
      category: '深空观测',
      headline: '中国天眼 FAST 捕捉到纳赫兹引力波的关键证据，宇宙正以低沉频率微微震颤。',
      source: '中国国家天文台 · FAST',
      detail: '中国脉冲星测时阵列利用 FAST 对数十颗毫秒脉冲星进行长期高精度监测，为超大质量双黑洞并合产生的宇宙背景引力波提供重要线索。'
    },
    {
      category: '深空观测',
      headline: '猎户座大星云深处，数百颗新生原恒星正从尘埃茧房里点亮第一束光。',
      source: 'NASA · ESA · Hubble',
      detail: '距离地球约 1344 光年的 M42 猎户座大星云，是离我们最近的大质量恒星诞生地，也是冬夜肉眼即可隐约辨识的朦胧星雾。'
    },
    {
      category: '深空观测',
      headline: '两百五十万光年外的仙女座星系，正以每秒百余公里的速度奔赴与银河的相逢。',
      source: 'NASA · Hubble',
      detail: '仙女座星系 M31 是本星系群中最大的螺旋星系，在无光污染的秋夜里，它是人类肉眼能够直接看见的最遥远天体。'
    },
    {
      category: '宇宙纪年',
      headline: '旅行者 1 号仍在两百四十亿公里外的星际空间前行，单程讯号需跨越近一整昼夜。',
      source: 'NASA · JPL',
      detail: '飞出太阳风层顶后，旅行者 1 号携带着那张收录地球风声、海浪与巴赫乐曲的金唱片，成为人类文明驶入恒星际空间的最远使者。'
    },
    {
      category: '深空观测',
      headline: '韦伯望远镜穿透鹰状星云尘柱，令沉睡在创生之柱内部的赤红星胚显现轮廓。',
      source: 'NASA · JWST',
      detail: '近红外光能够穿过致密的星际冷尘埃，原本在可见光下宛如雕塑的气体柱，在韦伯镜头中化作半透明的星光摇篮。'
    },
    {
      category: '太阳系纪实',
      headline: '土卫二南极冰壳之下喷涌着数百公里高的水汽羽流，暗海里藏着生命的化学拼图。',
      source: 'NASA · Cassini',
      detail: '卡西尼号探测器穿越土卫二的冰晶喷泉时，检测到液态水、有机分子与热液活动迹象，使其成为太阳系最具潜力的冰下海洋世界之一。'
    },
    {
      category: '深空观测',
      headline: '天鹅座北十字沿银河中轴舒展双翼，尾星天津四的光芒已穿行两千六百年。',
      source: 'IAU · 国际天文学联合会',
      detail: '天津四是一颗光度高达太阳数万倍的蓝白色超巨星，即便隔着两千余光年的深空，它依然在北半球夏夜的银河里清冽闪耀。'
    },
    {
      category: '太阳系纪实',
      headline: '木星大红斑这场跨越三个世纪的风暴，宽阔得足以安静容纳一整颗地球。',
      source: 'NASA · Juno',
      detail: '朱诺号木星探测器的微波辐射计显示，大红斑并非浅层云涡，它的气旋根系深入木星云顶之下数百公里。'
    },
    {
      category: '深空观测',
      headline: '蟹状星云仍在以每秒一千五百公里向外膨胀，那是公元 1054 年宋代客星的回声。',
      source: 'NASA · Chandra · Hubble',
      detail: '北宋天文学家在《宋史》中详实记录了“天关客星”昼见如太白的奇观，如今望远镜仍能看见它中心那颗每秒自转三十圈的脉冲星。'
    },
    {
      category: '深空观测',
      headline: '阿尔玛射电阵在智利五千米高原凝望原行星盘，见证尘埃如何凝结成新的世界。',
      source: 'ESO · ALMA',
      detail: '位于阿塔卡马沙漠的 66 面高精度天线协同工作，拍下年轻恒星周围宛如黑胶唱片纹路般的尘埃环，每一道缝隙都可能孕育着一颗新生行星。'
    },
    {
      category: '宇宙纪年',
      headline: '帕克太阳探测器正一次次俯冲日冕深处，成为人类史上最接近恒星的造物。',
      source: 'NASA · Parker Solar Probe',
      detail: '在碳复合材料隔热盾的守护下，帕克号以每小时超六十万公里的速度掠过太阳外层大气，直接采样太阳风的起源。'
    },
    {
      category: '深空观测',
      headline: '织女星曾在一万四千年前担任北极星，也将在一万两千年后重回天极王座。',
      source: 'IAU · 国际天文学联合会',
      detail: '由于地球自转轴长达 25800 年的岁差缓慢摆动，北天极在群星间画出一个宏伟的圆环，织女星与勾陈一轮流守望北方的夜空。'
    },
    {
      category: '深空观测',
      headline: '你今夜看见的每一克黄金与星尘，都曾诞生于遥远中子星并合的千新星余烬。',
      source: 'LIGO · Virgo · ESO',
      detail: '2017 年人类首次同时探测到双中子星并合的引力波与电磁对应体，证实了宇宙中绝大多数重元素锻造于这场璀璨的星体碰撞。'
    },
    {
      category: '太阳系纪实',
      headline: '嫦娥六号自月球背面南极-艾特肯盆地带回古老月壤，补全了月背演化拼图。',
      source: 'CNSA · 中国国家航天局',
      detail: '这是人类历史上首次从月球背面完成采样返回，为解开月球正背面地质二分性与早期撞击史提供了珍贵的实物样本。'
    },
    {
      category: '深空观测',
      headline: '参宿四这颗猎户座左肩的红超巨星，每一次微弱的明暗呼吸都牵动着全球望远镜。',
      source: 'ESO · VLT',
      detail: '欧洲南方天文台甚大望远镜的高分辨率成像揭示，参宿四在 2019–2020 年的“大变暗”源自恒星表面抛射出的巨型星周尘埃云。'
    },
    {
      category: '深空观测',
      headline: '天鹅座 X-1 距离地球约七千光年，是人类最早确认存在的恒星级黑洞之一。',
      source: 'NASA · Chandra',
      detail: '这颗质量超过二十倍太阳的黑洞正不断从蓝色超巨星伴星身上汲取炽热气体，在吸积盘边缘释放出强烈的 X 射线光辉。'
    },
    {
      category: '太阳系纪实',
      headline: '木卫二光滑的冰层下涌动着深达百公里的咸水海洋，潮汐引力为其维系着温暖。',
      source: 'NASA · Europa Clipper',
      detail: '欧罗巴快船号正奔赴木星系统，计划通过数十次近距离飞掠，探查木卫二冰壳厚度与潜在宜居海洋的化学线索。'
    },
    {
      category: '深空观测',
      headline: '距离我们四点二光年的比邻星，依然需要现代航天器飞行数万年方能抵达。',
      source: 'ESO · 欧洲南方天文台',
      detail: '比邻星是半人马座三星系统中最靠近太阳的红矮星，它周围运行着位于宜居带内的类地行星比邻星 b。'
    },
    {
      category: '深空观测',
      headline: '宇宙微波背景辐射以 2.725 开尔文的微温，至今仍在静静回荡着大爆炸的余温。',
      source: 'ESA · Planck',
      detail: '普朗克卫星绘出的全天微波背景图谱，定格了宇宙诞生仅 38 万年时的婴儿肖像，微小的温度起伏最终孕育出今天的万千星系。'
    },
    {
      category: '深空观测',
      headline: '昴星团的七姊妹蓝星穿过星际尘雾，在冬夜金牛座肩头织出银蓝色薄纱。',
      source: 'NASA · APOD',
      detail: '俗称“七姊妹星团”的 M45 是一群年龄仅约一亿年的年轻疏散星团，炽热的蓝白星光照亮了路过的反射星云。'
    },
    {
      category: '深空观测',
      headline: '爱因斯坦环将百亿光年外的星系弯折成完美的金环，让时空本身化作望远镜。',
      source: 'NASA · JWST',
      detail: '当遥远星系、前景大质量星系团与地球几乎排成一线时，前景引力场会弯曲光线，把背景星系拉伸成对称而梦幻的光环。'
    },
    {
      category: '太阳系纪实',
      headline: '火星黄昏的天空并非赤红，而是因细微尘埃散射出清冷幽静的淡蓝色余晖。',
      source: 'NASA · Curiosity',
      detail: '好奇号火星车在盖尔陨石坑拍下的日落画面显示，火星大气中的微米级尘埃更易前向散射蓝光，造就了与地球截然相反的蓝色黄昏。'
    },
    {
      category: '深空观测',
      headline: '大熊座北斗七星其实并非永恒定格，十万年后它们的自行将把勺柄拉成另一幅星图。',
      source: 'ESA · Gaia',
      detail: '构成北斗七星的七颗恒星距地球 78 至 124 光年不等，其中五颗同属大熊座移动星群，正以相近速度在银河中并肩前行。'
    },
    {
      category: '深空观测',
      headline: '环状星云 M57 是类太阳恒星晚年呼出的翡翠色星环，预示着太阳五十亿年后的归宿。',
      source: 'NASA · JWST',
      detail: '位于天琴座的环状星云距地球约 2500 光年，韦伯望远镜清晰呈现了它内部如蕾丝般繁复的电离气体丝与中心白矮星。'
    },
    {
      category: '深空观测',
      headline: '银河系中心人马座 A* 的四百万倍太阳质量黑洞，正牵引着数千亿颗恒星缓缓旋舞。',
      source: 'EHT · 事件视界望远镜',
      detail: '2022 年事件视界望远镜公布人马座 A* 首张照片，让我们得以直接望见自己家园星系心脏处那枚静默的引力漩涡。'
    },
    {
      category: '太阳系纪实',
      headline: '土星光环宽达二十八万公里，最薄处却只有十米，宛如浮在深空的冰晶轻纱。',
      source: 'NASA · Cassini',
      detail: '土星光环由无数大小从微尘到屋舍不等的水冰碎块组成，在阳光斜射下展现出令人屏息的细腻分层与暗影。'
    },
    {
      category: '深空观测',
      headline: '双鱼座深处那片静谧天区，藏着正对地球展开宏伟旋臂的幻影星系 M74。',
      source: 'NASA · ESA · JWST',
      detail: '距离地球约 3200 万光年的 M74 是教科书级别的宏伟设计螺旋星系，韦伯与哈勃的联合影像将其尘埃骨架与恒星形成区展现得纤毫毕现。'
    }
  ];

  function getLocalDailyCosmos(inputDate) {
    const parts = getBeijingDateParts(inputDate);
    let item = EXACT_DATE_MAP[parts.mmdd];
    if (!item) {
      const idx = Math.abs((parts.year * 37 + parts.dayOfYear) % COSMOS_POOL.length);
      item = COSMOS_POOL[idx] || COSMOS_POOL[0];
    }
    return {
      dateKey: parts.dateKey,
      dateLabel: parts.dateLabel,
      category: item.category || '今夜星讯',
      headline: item.headline,
      source: item.source,
      detail: item.detail || '',
      fromCloud: false
    };
  }

  function normalizeCosmosEntry(raw, fallbackDate) {
    const base = getLocalDailyCosmos(fallbackDate);
    if (!raw || typeof raw !== 'object') return base;
    const headline = String(raw.headline || '').trim();
    const source = String(raw.source || '').trim();
    if (!headline || !source) return base;
    return {
      dateKey: String(raw.dateKey || base.dateKey),
      dateLabel: String(raw.dateLabel || base.dateLabel),
      category: String(raw.category || base.category || '今夜星讯').slice(0, 10),
      headline: headline.slice(0, 56),
      source: source.slice(0, 32),
      detail: String(raw.detail || base.detail || '').slice(0, 180),
      fromCloud: Boolean(raw.fromCloud)
    };
  }

  return {
    EXACT_DATE_MAP,
    COSMOS_POOL,
    getBeijingDateParts,
    getLocalDailyCosmos,
    normalizeCosmosEntry
  };
});
