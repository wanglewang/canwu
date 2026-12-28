'use strict';

// 玩家可见文案的单一真源。
//
// 为什么单独一层：改版前「同一件事」在六个页面有六种写法（开始参悟 / 去参悟 / 就练这门 /
// 去练一局 / 回去修炼），四种 loading 各拟一次人（推演气机 / 翻检藏经阁 / 整理论道台 /
// 展开道牒），页脚口号在 6 个页面重复、还和洞府页头副标题撞车。文案散在 WXML 里既改不全，
// 也没法回归。这里把「跨页复用」的文案、区块标题、页头与术语词典收成一份纯数据：
//   - UI 是纯数据对象，可直接放进各页 data，由 WXML 用 {{copy.xxx}} 绑定；
//   - TERMS 同时驱动 components/term 的弹层与「修行指南 · 名词速查」，解释只写一遍；
//   - formatCost / formatGain 统一资源与收益的单位写法；进度在 WXML 里统一写成 {{a}} / {{b}}。
// 页面专属的叙事文案（功法描述、对手台词、玩法说明）仍留在各自的数据文件里，不搬到这里。

const BRAND = {
    name: '参悟',
    // 品牌口号只出现在分享卡上，负责韵味。它不承担解释责任：
    // 指南正文里那句「挂机是保底，参悟才是提速」才是给新手看的大白话，
    // 两处不同是刻意的——「等」在口号里够味，在规则里就指代不清了。
    slogan: '等是保底，练才是加速',
};

// 术语词典：key 稳定，页面 <term term-key="…"> 与指南速查节共用。
// desc 一律用大白话，不出现实现细节、不出现「本作 / 玩家 / 数据」等出戏词。
const TERMS = [
    { key: 'canwu', name: '参悟', group: '成长', desc: '入静室参一局，把本门往前推一关——走通了才算，是最主要的修行门径。' },
    { key: 'tier', name: '段位', group: '成长', desc: '未入门 → 入门 → 小成 → 大成 → 圆满 → 大圆满。它只有一个来源：这门走通了几关——走通第 10 关就是入门，走通第 1000 关就是大圆满。属性加成、本门新法与特效发挥都按它算。' },
    { key: 'rank', name: '品阶', group: '成长', desc: '功法分天地玄黄四阶，决定运功耗气、属性系数与可修境界。它不决定难度，也不加快进度——进度只由走通关数来。' },
    // 两种货币是新经济的骨架，必须能被查：一个只管花、一个只管攒，玩家分得清才不会问「灵力能买什么」。
    { key: 'qi', name: '灵力', group: '成长', desc: '运功的根本。闭关每一分钟养回 0.5 点，洞府里随时能打坐收一笔；参悟与切磋一次耗掉几点到几十点。有上限（气海：境界 + 真元），满了不再生。灵石能买它，它买不回灵石。' },
    { key: 'qihai', name: '气海', group: '成长', desc: '灵力的上限：境界基数（炼气 150 → 元婴 620）+ 真元每点 2 点，再乘心法的扩池加成。满了不再生，破境会拓深并当场补满。' },
    { key: 'stone', name: '灵石', group: '成长', desc: '青云界通用的钱。切磋与秘境挣来，用来换功法、布阵破境，也能一枚换 100 点灵力（主页点灵石那一格）。参悟一分不出，所以每一枚都要掂量。' },
    { key: 'decay', name: '境界超限', group: '成长', desc: '人物境界超过功法可修上限后，照样能练，只是每局耗气 ×1.5；进度与属性照给，但该换更高阶的功法了。' },
    { key: 'fene', name: '份例', group: '成长', desc: '每天参悟满 3 次可领的份例：灵力 +60。气海装不下多少就领多少，余下的散去——先练一局腾出空位更划算。灵石不在份例里。' },
    { key: 'offline', name: '闭关收获', group: '成长', desc: '离开期间照常养回灵力，一次最多算 8 小时；灵力装满气海就不再涨，回来第一件事是先收。人在洞府时也能随时「打坐」收一笔。闭关只养灵力，关卡进度只在参悟里推。' },
    { key: 'breakthrough', name: '蓄力停区', group: '成长', desc: '突破境界时的一次试炼：长按蓄力，松手停在两道红线之间才算破关。' },
    { key: 'daodie', name: '道牒', group: '去处', desc: '记录身份、战力、称号、成就与存档的道牒。' },
    { key: 'daohao', name: '道号与道相', group: '去处', desc: '自己起的称呼与自动生成的道相：道相按编号换配色与法印，境界越高多一道光环。' },
    { key: 'cangjingge', name: '藏经阁', group: '去处', desc: '宗门六宫格里的去处：用灵石兑换功法，未习得的全部功法与图鉴都在那里。灵石在这里买的是功法，在主页买的是灵力，两处都是花，来路只有切磋与秘境。' },
    { key: 'jiyuan', name: '机缘', group: '去处', desc: '参悟时极小概率拾得残卷，是「不花灵石拿功法」的第三条路；不给灵力也不给灵石。' },
    { key: 'sanke', name: '今日三课', group: '成长', desc: '主页的三件日常：参悟一局、切磋或探秘境一场、领今日份例。三件都做成额外给一笔灵石，没做不扣，第二天照常刷新。' },
    { key: 'poleijing', name: '破记录', group: '对战', desc: '在仙榜挑一位道友，打他某门功法留下的那一关。分数比对方留下的成绩高就算破，第一次破给灵石。竞技只比分，不推进你的关卡。' },
    { key: 'codex', name: '功法图鉴', group: '去处', desc: '藏经阁里点开任意一枚玉简展开的详情：玩法规则、练成所得与习得路径。未习得也能查全本，锁的只是开练。' },
    { key: 'worlds', name: '此界之外', group: '去处', desc: '暂未开放的后续世界；当前只有青云界可玩。' },
    { key: 'code', name: '战力码', group: '对战', desc: '以 CW1- 开头的一串码。复制给朋友，对方粘贴后就能和你的镜像过招。' },
    { key: 'mirror', name: '镜像', group: '对战', desc: '按战力码还原出的「另一个人」，不用同时在线也能打一场。' },
    { key: 'mijing', name: '秘境', group: '对战', desc: '只出灵石、不掉功法的去处，也是除切磋之外唯一的灵石来源。每场都要运功 2～5 点灵力。' },
    { key: 'stageRule', name: '本门新法', group: '玩法', desc: '这门走到某一段后新增的规则或便利，每门功法各不相同，准备页会逐条列出。' },
    { key: 'shen', name: '心神', group: '玩法', desc: '部分玩法的容错次数，误触一次扣一盏，耗尽即失败。' },
    // 「息」是部分参悟玩法的计时单位，HUD、香炷、罚时按它走，却从来没解释过。
    // 三秀撷英诀是步数制（手数预算 + 每步 30 秒思考限时），局内不出现「息」。
    { key: 'xi', name: '息', group: '玩法', desc: '计时单位，一息即一秒。多数玩法局内那一炷香、倒计时与「扣 1 息」都按息算；三秀撷英诀按手数，不按息。' },
];

// 跨页复用文案。WXML 只能写 {{copy.xxx}}，不许再抄一遍字面量。
const UI = {
    // 页脚只有指南页那一行品牌。别的页脚一律是「本页说明」这一个入口——
    // 曾经有过一句「有不明之处？见修行指南 ›」的页脚口号，六个页面各印一遍，
    // 后来改成每页一个入口，那句就没人引用了，已删（断言见 tests/layout.test.js）。
    footGuide: '参 悟 · 青云界',

    // 首屏标题区：三页各一组楷体大标题 + 朱砂方印，同一套版式。标题只报「这一页是什么」，
    // 不写规则或介绍句；页头仍由原生导航栏留白，这里只是内容区的第一块。
    // 宗门页画屏化后没有页头：Tab 名即身份，画即门面，indexKicker/indexTitle/indexSeal 已删。
    mast: {
        libraryKicker: '灵石换法',
        libraryTitle: '藏经阁',
        librarySeal: '经',
        bagKicker: '随身宝库',
        bagTitle: '洞天宝库',
        bagSeal: '藏',
        profileKicker: '人物道牒',
        profileTitle: '主页',
        profileSeal: '牒',
    },

    // 宗门页：画屏上只有热区与红点，文字全部收进执事堂弹层。
    // 宗门等级 / 贡献暂未设定，等宗门成长闭环落地再上，占位词不再进真源。
    sect: {
        biz: '执事堂',
        logs: '最近事迹',
        emptyLog: '山门清静，暂无新事。',
    },

    // 主页修行动态：一句当前目标 + 去处，不做任务列表。
    goal: {
        kicker: '修行动态',
        goPractice: '去参悟',
        goBreak: '去突破',
        goBag: '去背包',
    },

    // 日常四行的行名（机缘 / 打坐）：整组收在宗门执事堂弹层，主页不再有日常入口。
    daily: {
        chance: '今日机缘',
        meditate: '闭关打坐',
    },

    // 状态：只说在等什么，不拟人、不写「气机 / 翻检 / 整理论道台」这类黑话。
    loading: '正在读取进度…',
    errorTitle: '读取存档失败',
    errorDesc: '可以再试一次，或到「道牒」导入存档码。',
    emptyLog: '暂无记录，可先参悟一局。',
    emptyBoard: '榜单暂无记录，参悟一局就能上榜。',
    emptySkills: '暂未习得功法',

    // 按钮：同一动作只有一个说法。两级不许混成一个词：
    //   参悟     = 从功法列表进这一门的详情（还没开局，进去先看关卡与代价）；
    //   开始参悟 = 在详情页里真的打一局。
    actions: {
        start: '开始参悟',
        practice: '参悟',
        continuePractice: '继续参悟',
        swap: '换一门 ›',
        leave: '退出',
        close: '关闭',
        cancel: '取消',
        // 领奖别用自造词：它同时被领奖弹层和纯关闭弹层用，
        // 存档码那屏也跟着用就说不通了。拆成两句：领奖走 claim，关弹层走 confirm。
        claim: '领取',
        confirm: '确定',
        retry: '重试',
        expand: '展开 ›',
        collapse: '收起',
        expandAll: '全部展开',
        collapseAll: '全部收起',
        goSkills: '去背包',
        goLibrary: '去藏经阁',
        goBattle: '去切磋',
        goHome: '去闭关',
        // 弹窗里跳往目标页的通用动作：落点由机缘自己带，文案只说「前往」。
        go: '前往',
        // 发布必备的四个词：游客入口、去登录、客服、协议。
        goLogin: '登录以同步',
        contact: '联络执事',
        privacy: '隐私与协议',
        // 切磋与秘境各一支动作：同一件事用同一个词，两页不再各写一遍。
        challenge: '挑战',
        rechallenge: '再战',
        enterSecret: '入秘境',
        reenter: '再探',
        buy: '换取',
        allAchievements: '全部成就',
        // 道牒：人物页与结算卡共用同一张图，两个入口同一句词。
        makeCard: '生成道牒',
        // 参悟结算：金按钮是「再来一局」（打完多半还想连刷），文字链才是「留在本页」——
        // 留下的是刚打完的那一屏盘面，不是退到准备页。
        stay: '留在本页',
        again: '再来一局',
        back: '返回',
        // 局内右上角那个小字：中途退出本局。不写「结束本局」——那个位置只有两个字宽，
        // 而且它问完再退，写长了反而像主按钮。
        endRound: '结束',
        backSkills: '返回功法',
        backHome: '回洞府',
        cancelStart: '暂不开始',
        reviewRecord: '上局战绩',
        // 每页唯一的「说明」入口。参悟页的这一处在准备页右上角：
        // 局中切页=本局作废，所以整篇规则只能在开局前看。
        help: '说明',
        // 阵灯推演：一盘推演走进死胡同时的退路，不叫「重开」——重开会换盘，
        // 复位只把这一盘放回开局，是本局内的可逆操作。
        resetBoard: '复原本局',
        // 首局手把手：跳过就是「我看懂了」，不用二次确认——它本来就不是必须走完的门槛。
        skipTeach: '跳过指引',
    },

    // 洞天宝库（背包）：功法收藏与自创传承做成两枚页签，正在参悟主卡与功法典藏挂在收藏页签下，
    // 自创横幅、已建清单与快捷功能挂在自创页签下。
    bagPage: {
        statOwned: '功法收藏',
        statOwn: '自创传承',
        heroTag: '正在参悟',
        heroCostPrefix: '预计消耗灵力 ',
        practicing: '参悟中',
        sectionTomes: '功法典藏',
        allPrefix: '全部 ',
        filter: '筛选',
        filterAll: '全部品阶',
        ownSub: '你的独门传承与修行任务',
        create: '创造',
        quickPickSub: '自创功法',
        quickFocusLog: '专注记录',
        quickFocusLogSub: '回看专注',
        quickLog: '修行日志',
        quickLogSub: '每日修行',
        emptyOwn: '还没有自创功法，点上方「创造」开一门',
    },

    // 自创功法（番茄钟）：用现代白话，不套修仙口吻。规则只讲一遍在说明页，页面只留数字与按钮。
    own: {
        title: '自创功法',
        // 主页悬浮入口现在直达今日修行（自创功法的日常执行处），浮标跟着改叫「日常」。
        floatLabel: '日常',
        listTitle: '已建功法',
    },

    // 新建 / 编辑功法页。
    plan: {
        titleNew: '新建功法',
        titleEdit: '编辑功法',
        nameLabel: '名称',
        namePlaceholder: '给这门功法起个名',
        advancedTitle: '高级设置',
        advancedHint: '执行方式、状态、休息、单位、时刻与推荐约束',
        advancedExpand: '展开',
        advancedCollapse: '收起',
        modeLabel: '模式',
        modePomodoro: '番茄钟',
        modeCheckin: '打卡',
        priorityLabel: '推荐优先级',
        priorityHigh: '优先',
        priorityNormal: '常规',
        priorityLow: '放后',
        focusLabel: '专注时长',
        breakLabel: '休息时长',
        noBreak: '不休息',
        measureTitle: '计量规则',
        measureTypeLabel: '计量方式',
        measureUnitLabel: '单位',
        measureRecordLabel: '记录方式',
        measureTargetLabel: '目标值',
        measureTargetPlaceholder: '填目标值',
        measureCount: '次数',
        measureTime: '时间',
        measureVolume: '容量',
        measureDistance: '距离',
        measureQuantity: '数量',
        measureMass: '重量',
        measureNone: '只记完成',
        recordValue: '每次填实际量',
        recordCount: '每次打卡',
        recordLog: '只记数值',
        chaptersTitle: '章节',
        chapterPlaceholder: '章节名',
        execLabel: '执行方式',
        execIndependent: '独立执行',
        execSequential: '顺序执行',
        planStatusLabel: '状态',
        planStatusOn: '启用中',
        planStatusOff: '已停用',
        strictLabel: '推荐约束',
        strictOn: '严格按时刻',
        strictOff: '不限推荐',
        chapterPause: '停',
        chapterResume: '启',
        addChapter: '添加章节',
        createAndStart: '创建并开始',
        createAndSave: '创建并返回',
        saveAndBack: '保存并返回',
        saveOnly: '仅保存',
        deletePlan: '删除功法',
        deleteTitle: '删除这门功法？',
        deleteBody: '会连同这门功法的全部记录一起删除，无法恢复。',
        deleteConfirm: '删除',
        deleteCancel: '取消',
        saved: '已保存',
        removed: '已删除',
        tooManyChapters: '最多 30 章',
        tooManyTomatoes: '每章最多 20 个番茄',
        tooFewTomatoes: '每章至少 1 个番茄',
        draftHint: '新建未保存的内容自动存为草稿；编辑已有功法退出时自动保存',
        noPlan: '这门功法已删除',
        scheduleTitle: '频率',
        schedDaily: '每天',
        schedWeekly: '每周',
        schedMonthly: '每月',
        schedYearly: '每年',
        schedCycle: '指定周期',
        schedFrom: '开始时间',
        schedTo: '结束时间',
        schedYearDate: '每年哪一天',
        schedYearDatePlaceholder: '选月日',
        schedCycleDays: '每隔',
        schedCycleDaysUnit: '天',
        schedAnchorDate: '从哪天起',
        schedAnchorPlaceholder: '选起算日',
        cycleWinsTitle: '各天时段',
        cycleDayPrefix: '第',
        cycleDaySuffix: '天',
        cycleRest: '休息',
        cycleWinHint: '周期天数超过 14 天时暂不支持逐日单独设置，时段统一按「开始时间 / 结束时间」生效，且每轮只在第 1 天轮到',
        timesLabel: '每日时刻',
        addTime: '＋ 加时刻',
        evenTimes: '按次数均分',
        timeDup: '这个时刻已经加了',
        timeMax: '最多 20 个时刻',
        weekLabels: ['一', '二', '三', '四', '五', '六', '日'],
    },

    // 番茄钟页。
    focus: {
        start: '开始专注',
        pause: '暂停',
        resume: '继续专注',
        abandon: '放弃本轮',
        skipBreak: '跳过休息',
        nextRound: '进入下一轮',
        startBreakPrefix: '开始休息（',
        startBreakSuffix: '）',
        themeLabel: '本轮主题',
        themePlaceholder: '这一轮要专心做什么',
        themeEmpty: '（未填写主题）',
        stateReady: '准备专注',
        stateFocusing: '专注中',
        statePaused: '已暂停',
        stateBreaking: '休息中',
        stateSettle: '已完成',
        statToday: '今日专注 / 分钟',
        statStreak: '连续 / 天',
        statDone: '累计 / 个番茄',
        settleTitle: '专注完成',
        settleBadge: '+1 个番茄',
        notePlaceholder: '记下这一轮的收获，可以不填',
        logLink: '专注记录',
        editLink: '编辑功法',
        abandonTitle: '放弃本轮？',
        abandonBody: '这一轮还没到点。放弃后会记下已专注的时间，但不计入完成。',
        abandonConfirm: '放弃',
        abandonCancel: '继续专注',
        makeup: '已经做过，补记本轮',
        makeupTitle: '补记本轮？',
        makeupBody: '按这一轮的计划时长记为完成，并计入今日专注与累计番茄。只在你确实已经做过时使用。',
        makeupConfirm: '补记',
        makeupCancel: '取消',
        makeupDone: '已补记本轮',
        makeupFail: '补记没有写进去',
        breakOver: '休息结束，可以开始下一轮了',
        deleted: '这门功法已删除',
        // 打卡详情态：打卡功法与番茄钟一样先进详情页，记数按钮只在这里。
        checkinOnce: '记一次',
        checkinValue: '记一笔',
        checkinHint: '做完随手记一笔，进度就往目标上走一格；不用连续计时。',
        checkinNoteLabel: '本次备注',
        checkinNotePlaceholder: '记下这次的情况，可以不填',
        recentCheckinTitle: '最近一笔',
        recentCheckinCancel: '取消这一笔',
        makeupCheckin: '补记其它时间',
        makeupCheckinTitle: '补记打卡',
        makeupCheckinDate: '实际日期',
        makeupCheckinTime: '实际时间',
        makeupCheckinValue: '实际数量',
        makeupCheckinToastPrefix: '已补记到 ',
        makeupCheckinToastMid: ' · ',
        makeupCheckinInvalid: '选一个不晚于现在的时间',
        chapterOvertime: '加练',
        progressDone: '本章 ',
        progressUnit: ' 个番茄',
        allDone: '全部章节已完成 · 加练中',
        settleMinute: ' 分钟 · ',
    },

    // 专注记录页。
    focusLog: {
        empty: '还没有记录。完成一轮专注或记一次打卡后会记在这里。',
        today: '今天',
        yesterday: '昨天',
        done: '已完成',
        makeupDone: '已完成 · 补记',
        abandoned: '未完成',
        checkinPrefix: '已记 ',
        daySumCheckinPrefix: ' · 打卡 ',
        daySumCheckinSuffix: ' 次',
        themeLabel: '主题',
        none: '（未填写）',
        noNote: '没有笔记',
        morePrefix: '显示更早的记录（还有 ',
        moreSuffix: ' 条）',
        daySumPrefix: '当日共 ',
        daySumSuffix: ' 分钟',
        underMinute: '不足 1 分钟',
        minutesUnit: '分钟',
        cancelCheckin: '取消这条打卡',
        cancelTitle: '取消这条打卡？',
        cancelBody: '取消后会从记录与当日进度中移除这一笔，无法恢复。',
        cancelConfirm: '确认取消',
        cancelKeep: '保留',
        cancelDone: '已取消这条打卡',
        cancelFail: '这条打卡已不存在',
    },

    // 今日修行：候选直接取自玩家自己建的自创功法，按当下是否合适给出继续、开启与探索三档推荐。
    // 同样用现代白话，不套修仙口吻；口吻与番茄钟一致（任务、开始任务、今日已做）。
    pick: {
        name: '今日修行',
        tagline: '修行进行中',
        gainPrefix: '今日已获得 ',
        gainSuffix: ' 次成长',
        gainMotto: '每一次行动，都是一次积累。',
        primaryLabel: '推荐修行',
        othersTitle: '还可以尝试',
        emptyHero: '还没有自创功法。先建一门，之后每次来这里都会替你挑一件现在合适的事。',
        emptyAction: '去新建功法',
        startTask: '开始修行',
        recordDialogTitle: '记一笔',
        recordPlaceholderPrefix: '填数量（',
        recordPlaceholderSuffix: '）',
        recordInvalid: '填一个大于 0 的数',
        recordConfirm: '记下',
        recordCancel: '取消',
        reroll: '换一个',
        tierContinue: '继续修行',
        tierStart: '开启修行',
        tierExplore: '自由探索',
        reasonInProgressPrefix: '还没达标、仍在积累的事项排在最前：',
        reasonInProgressSuffix: '，所以推荐这件',
        reasonDone: '今日目标已达成，因此让位给还在积累的事项，随时可以继续记录',
        reasonPomoAgain: '今天已经练过一轮，接着练最顺，但让位给今天还没开始的事项',
        reasonDueTimePrefix: '到 ',
        reasonDueTimeSuffix: ' 了，正是约定的时刻，所以排在前面',
        reasonAny: '正处在约定的时段里，随时可以开始',
        reasonNever: '还没有体验过，新事项会排在探索档的前面',
        reasonWaiting: '还没到约定的时刻，先排在今天的计划里',
        reasonPassedTime: '今天的时段已过，仍算今天计划内，排在后面',
        reasonLaterTimePrefix: '下一次 ',
        reasonLaterTimeSuffix: ' 再做，还没到点所以先排在计划里',
        reasonEarly: '还没到约定的日期，因此排在探索档，可以提前体验',
        reasonCycleRest: '今天是周期里的休息日，排在探索档，想做也可以',
        reasonOffDay: '今天不是约定日，因此排在探索档，想提前做也可以',
        reasonExpired: '约定的日子已经过去，排在探索档，想做也可以',
        reasonLongAgoPrefix: '已有 ',
        reasonLongAgoSuffix: ' 天没做，越久没做排得越靠前',
        reasonFree: '没有特别的原因，同分随机轮换，试试新的',
        reasonPriorityHigh: '；已标记「优先」，排到了前面',
        reasonPriorityLow: '；已标记「放后」，排在后面，想做随时可以做',
        minUnit: ' 分钟',
        todayTitle: '今日已做',
        todayEmpty: '今天还没有记录，选上面的一件开始吧。',
        todayCountPrefix: '今日已做 ',
        todayCountMid: ' 门 · 专注 ',
        todayCountSuffix: ' 分钟',
        todayCheckinPrefix: ' · 打卡 ',
        todayCheckinSuffix: ' 次',
        checkinToastPrefix: '已记 ',
        checkinToastMid: ' · ',
        checkinDoneTag: '今日已达标',
        pausedTag: '已停用',
        priorityHighTag: '优先',
        priorityLowTag: '放后',
        logLink: '专注记录',
        poolTitle: '自创功法',
        poolCountPrefix: '已建 ',
        poolCountSuffix: ' 门',
        groupCountPrefix: '共 ',
        groupCountSuffix: ' 个事项',
        groupEdit: '编辑功法',
        sheetCancel: '取消',
        poolEmpty: '还没有自创功法。新建一门，它就会进到这里。',
        planAdd: '新建功法',
        planEdit: '编辑',
        planGo: '修行',
        planCheckin: '打卡',
        planDoneTag: '今日已做',
        needTask: '还没有自创功法，先建一门',
        onlyOne: '没有别的可以换了，再建一门功法吧',
        // 番茄钟以「从今日修行进来」身份运行时的文案。
        focusTodayPrefix: '今日已做 ',
        focusTodayMid: ' / ',
        focusTodaySuffix: ' 门',
        backLink: '返回今日修行',
        settleNext: '完成，看下一件',
    },

    // 页面名只有一处真源：data/navigation.js 的 PAGE_TITLES（导航标题、tabBar、
    // 说明页标题都从那儿取）。这里曾有一份 copy.pages 同名表，与它并存时
    // 改一处必忘另一处，已删。

    // 登录页：主按钮之外只多两句——游客入口与协议那句。
    login: {
        guest: '先不登录 · 本机玩',
        agree: '登录即表示同意',
    },

    // 区块标题：用白话说清里面是什么，不用「就差一点 / 近况」这类含糊词。
    // 只留 WXML 真会绑定的那几个；页面自己写死标题的不在这里占位（写死在页面里的
    // 那份没法回归，但留着同名的键更糟——改一处忘一处）。
    sections: {
        today: '今日份例',
        // 切磋与秘境共用的两块：战力条与对手列表。两页各写一遍就会有一页先改。
        myPower: '我的战力',
        rivals: '同门与来客',
        duel: '约战',
        secrets: '可探之处',
        // 参悟准备页的规则块已整块撤掉，规则全文只在右上「说明」，这里不再留标题。
        battleCode: '战力码 · 和朋友约战',
        glossary: '名词速查',
        guideToc: '目 录',
        codexPlay: '本门所修',
        codexGain: '练成之后',
        codexUnlock: '如何习得',
        // 本门简介的来历与风味收在说明页「这一门」节；准备屏不再为它立块。
        // 换功法在准备页的页内弹层，所以只留 swapTitle 一个标题。
        swapTitle: '换一门功法',
        // 仙榜的三个排名维度。切换项与榜单行首列共用这几个词，别在页面里再写一遍。
        rankPower: '战力',
        rankCategory: '类别进展',
        rankSkill: '功法进展',
        rankUnlisted: '暂未上榜',
        // 竞技结算的两个去处：回榜重新挑人、留在本门静室再比一场。
        duelBackBoard: '回仙榜',
        duelAgain: '再比一场',
        // 今日三课：把散着的日常动作串成一条阶梯。
        questTitle: '今日三课',
        questHint: '做完三件，额外得灵石',
        questReward: '额外灵石 · 只此一份',
    },

    // 跨页共用的短标签。玩家看的是盘与本局的进度，这些词不写进页面里，
    // 免得主页和人物页各写一遍、改一处忘一处。
    labels: {
        boardSpec: '本段盘面',
        boardChange: '本关变化',
        // 盘上读数的小标签：先说「剩余」再摆秒息数，评级徽章已退役。
        remaining: '剩余',
        dailyLeft: '还差',
        times: '次',
        // 主页机缘行的短信号：只说这里有件事可做，叙事留给点开的弹窗。
        chanceHint: '今天有一件小事可做',
    },

    // 功法图鉴：未习得也能查全本功法。状态与按钮只说明「现在能不能做什么」，不写黑话。
    // 状态词只留页面真会用到的那几个；解锁路径本身由引擎给 label（见 utils/game.js
    // 的 unlockInfo），这里不再维护第二份同义说法。
    states: {
        learned: '已习得',
        buyable: '可换取',
        walked: '已走过',
        unwalked: '未走过',
        claimed: '今日已领',
    },

    // 开山礼：全服一次性发放，钱直接进账，这张卡只是解释「为什么口袋里多了一笔」。
    // 所以按钮是「知道了」而不是「领取」——没有可领的动作，写「领取」会让人以为
    // 不点就没了（点了也没有第二份）。
    gift: {
        title: '开山礼',
        sub: '全服一份，只此一次',
        stoneLabel: '灵石',
        note: '已直接入账，不用再点一次。灵石可在藏经阁换功法、布阵破境，也能在洞府里换灵力。',
        confirm: '知道了',
    },

    hints: {
        guideToc: '点标签直接跳到那一节，不用往下翻。',
        // 指南页「名词速查」那一节的首行。只能在 JS 里读到（quote 进 lines 数组），
        // WXML 里搜不到这个键——按「有没有被 WXML 引用」判死活会把它误删一次。
        glossary: '按「成长 / 去处 / 对战 / 玩法」分组，有不明之处可回来查。',
    },
};

// 界面引导的逐步提示。每步一个锚点 + 一句不超过十五字的话——它负责指路，
// 不负责解释规则（规则仍在说明页与问号里）。锚点是 data-tour 属性名，不是样式类；
// 改皮肤、改布局不会把引导指错地方。加新流程只在这里加一组，页面只传 tourKey。
const TOURS = {
    home: [
        { anchor: 'home-tiles', tip: '点山门里的建筑，直接进对应去处' },
    ],
    practice: [
        { anchor: 'practice-start', tip: '选好关卡，点这里开局' },
        { anchor: 'practice-help', tip: '规则不明白，点这里看说明' },
    ],
};

// 分享卡文案。一份一句，说清「点进来能玩到什么」：标题只写这一页的价值，
// 不写「快来看」这类空话（微信好友列表里一屏十几张卡，空话没人点）。
// 判据是「好友不认识这些词也会不会点」——门内黑话（功法正名、玩法名）只作点缀，
// 主角要是外人也看得懂的身份与战报：境界、战力、走通了几门。
const SHARE = {
    skills: '我在修仙，手上攒了好几门功法',
    library: '来藏经阁，挑一门趁手的功法',
    board: '修仙战力榜，我的名次在这',
    titles: '修行路上攒下的名号，都记在这里',
    log: '修行日志：每一局都留下了痕迹',
    help: '修仙入门：规则与术语一页说清',
    // 参悟页战场报：{skill} 是功法正名，{realm} / {power} 是分享者的身份，
    // 由页面用引擎现值填。外人哪怕不认识功法名，也看得懂「筑基 · 战力 150」。
    practice: '我在参悟「{skill}」· {realm} 战力 {power}',
    focus: '番茄钟：专注一轮，记下收获',
};

function termOf(key) {
    for (let i = 0; i < TERMS.length; i += 1) if (TERMS[i].key === key) return TERMS[i];
    return null;
}

// 境界超限：只影响「一局烧多少灵力」，不影响能不能练、也不影响进度。
// 必须写明「照样能练」：只写「已超可修上限」，玩家会读成「这门作废了」——
// 金丹期练黄阶正是这个误读的高发处（黄阶上限只到筑基）。
function decayText(kind, realmName) {
    // 两件事必须分开说：超上限是「加价」（还能练），未到门槛是「修不动」（连开局都不给）。
    // 把未到门槛也写成「耗气 ×1.5」，等于告诉玩家这门还能练——他点进去只会被拒。
    if (kind !== 'above') {
        return '人物境界未到「' + realmName + '」门槛：本门现在修不动，先把境界提上去。';
    }
    return '人物境界已超本门可修上限「' + realmName + '」，照样能练，本局耗气 ×1.5；'
        + '进度照推，属性加成照拿。';
}

// 参悟准备页的耗气口径：只奖不罚。开局前就说清这一局会不会吃到换门优惠。
function practiceNote(cross, crossQi) {
    const save = '触类旁通 · 耗气 ×' + Number(crossQi).toFixed(2);
    return cross
        ? '本局换了功法 · ' + save
        : '同一门连练没有额外代价 · 换一门另有' + save;
}

// 藏经阁的价格：只收灵石。灵力是练功的燃料，不参与交易。
function formatCost(stone) {
    return '灵石 ' + stone;
}

// 一份收获的写法：先气后石，为 0 的那一项不写。
// 参悟不产资源之后，这里只剩「每日份例」在用——份例给的是灵力，灵石一分不给。
function formatGain(qi, stone) {
    const parts = [];
    if (qi > 0) parts.push('灵力 +' + qi);
    if (stone > 0) parts.push('灵石 +' + stone);
    return parts.length ? parts.join(' / ') : '没有所得';
}

// 进度不在这里再包一层：它只有「当前 / 目标」两个数字、没有单位要拼，
// WXML 直接写 {{a}} / {{b}}，tests/layout.test.js 会挡住无空格写法。
// 名次不是这种「当前 / 目标」：没上榜时得一并说出差多少战力，才有个够得着的目标。
function formatRank(rank) {
    return rank > 0 ? '榜上第 ' + rank + ' 名' : '暂未上榜';
}

function formatRankGap(gap, rankLimit) {
    return gap > 0 ? ' · 距第 ' + rankLimit + ' 名还差 ' + gap + ' 战力' : '';
}

module.exports = {
    BRAND: BRAND,
    TERMS: TERMS,
    UI: UI,
    SHARE: SHARE,
    TOURS: TOURS,
    termOf: termOf,
    decayText: decayText,
    practiceNote: practiceNote,
    formatCost: formatCost,
    formatGain: formatGain,
    formatRank: formatRank,
    formatRankGap: formatRankGap,
};
