const { invitation, signupOptions } = require("../../utils/invitation");
const { buildEditForm } = require("../../utils/activityForm");

function screens() {
  const people = Array.from({length:7}, (_, id) => ({
    id, userId:String(id), name:id ? "小雨" : "阿禾", avatarUrl:"portrait" + id + ([2,4].includes(id)?".png":".jpg")
  }));
  const activity = {
    _id:"42", name:"日落桨板局", createdBy:"0", participants:people, checkinCount:5, maxParticipants:12,
    status:"未开始", detailStatusTag:"报名中", startTime:"2032-06-12T16:30:00", endTime:"2032-06-12T20:00:00",
    locationName:"金鸡湖 · 月光码头", remark:"一起划进晚霞里，零基础也欢迎。\n桨板和救生衣都备好了，记得带换洗衣物。",
    activityCoverId:"patryk-wojciechowicz-007", largeCardBgImageUrl:"lake-images.jpg",
    subItems:["湖上桨板","湖畔晚餐"].map((name,i) => ({
      name, id:i+1, current_participants:5-i, max_participants:8,
      start_time:"2032-06-12T"+(i?"18:30":"16:30")+":00", end_time:"2032-06-12T"+(i?"20:00":"18:00")+":00"
    }))
  };
  const invite = invitation(activity);
  const form = buildEditForm(activity);
  const shared = { statusBarHeight:44, safeBottomRpx:46, footerSafeAreaRpx:50, bottomBarSafeAreaRpx:46, bottomBarHeightRpx:154,
    invite, activity, activityTimeText:invite.interval, form, detailContentVisible:true, primaryActionLabel:"立即报名" };
  const cases = {};
  function add(code, page, data, expected) {
    cases[code] = { page, data:{ ...shared, ...data }, expected };
  }
  const create = (code, data, expected) => add(code,"activity_create",{step:2,...data},expected);
  const edit = (code, data, expected) => add(code,"activity_edit",{activityId:"42",participantCount:7,...data},expected);
  function detail(code, data, expected, changes = {}) {
    const a = {...activity, ...changes};
    detailWithActivity(code,a,data,expected);
  }
  function detailWithActivity(code,a,data,expected) {
    add(code,"activity_detail",{activity:a,invite:invitation(a,"1"),participantDrawerList:a.participants,...data},expected);
  }
  const manager = {canManageActivity:true};
  const signup = {subItemSignupContainerRendered:true,showSubItemSignup:true,signupSheetContentHeightRpx:1073,
    signupOptions:signupOptions(invite.projects,[]),signupSelection:[]};
  const selected = {...signup,signupSelection:[1,2],signupOptions:signupOptions(invite.projects,[1,2])};
  const confirm = title => ({sheet:"confirm",confirmation:{title}});
  const receipt = {sheet:"receipt",receiptTitle:"报名成功"};
  const joined = {hasSignedUp:true,subItems:activity.subItems.map(i=>({...i,signed_up:true}))};
  const running = {status:"进行中",hasSignedUp:true};
  const end = {status:"已结束",detailStatusTag:"已结束"};
  const album = [{id:1,author:"小雨",thumbnail_url:"lake-images.jpg"}];
  const poll = {options:["桨板","晚餐"],counts:[4,2],deadline:activity.startTime,question:"先去哪儿？"};
  create("A01",{step:1,loadingCovers:true},"选择一张封面");
  create("A02",{},"报名设置");
  create("A03",{sheet:"info"},"活动名称");
  create("A04",{sheet:"time",sheetTitle:"活动时间",pickerVisible:true,pickerTarget:"end"},"选择结束时间");
  create("A05",{sheet:"place"},"地图选点");
  create("A06",{sheet:"quota",sheetTitle:"报名设置",minParticipants:3,form:{...form,subItems:form.subItems.map(item=>({...item,current_participants:0}))}},"quotaInput");
  create("A07",{step:1,draftOpen:true,draft:{form}},"继续编辑");
  create("A08",{preview:true},"立即发布");
  detail("A09",manager,"管理");
  detail("A10",{sheet:"share"},"分享给微信好友");
  detail("A11",{...manager,...signup},"选择报名项目");
  detail("B01",manager,"管理");
  edit("B02",{},"编辑活动");
  edit("B03",{coverPickerVisible:true},"wx-activity-cover-picker-sheet");
  edit("B04",{invite:invitation({...activity,activityCoverId:"ardhira-putra-001"})},require("../../utils/inviteColors")["ardhira-putra-001"][2]);
  edit("B05",{sheet:"quota",minParticipants:7},"不能低于当前人数");
  edit("B06",{preview:true,reviewSummary:"地点、时间"},"保存修改");
  detail("B07",manager,"新地点",{locationName:"新地点"});
  edit("B08",{sheet:"exit"},"放弃修改");
  edit("B09",{sheet:"error",saveError:"稍后再试"},"稍后再试");
  create("B10",{copyMode:true},"复制活动");
  detail("B11",receipt,"报名成功",{participants:people.slice(0,1)});
  detail("C01",{},"inv-members",{subItems:[]});
  detail("C02",{...manager,sheet:"manage"},"报名设置");
  detail("C03",{...manager,sheet:"people"},"移除");
  detail("C04",confirm("移除参与者"),"移除参与者");
  detail("C05",confirm("暂停报名"),"暂停报名");
  detail("C06",{sheet:"manage"},"恢复报名",{signupEnabled:false});
  detail("C07",{sheet:"notice"},"公告标题");
  detail("C08",{sheet:"poll",pollOptions:poll.options},"投票选项");
  detail("C09",confirm("取消整场活动"),"取消整场活动");
  detail("C10",{...manager,primaryActionLabel:"选择项目报名"},"选择项目报名");
  detail("C11",{},"报名暂停",{signupEnabled:false});
  detail("D01",{sheet:"people",isAdmin:true},"补签",running);
  detail("D02",confirm("管理员补签"),"管理员补签",running);
  detail("D03",confirm("撤销签到"),"撤销签到",running);
  detail("D04",{projectMembersContainerRendered:true,showProjectMembers:true,projectMembers:people},"project-member-row");
  detail("D05",{},"发起人公告",{announcement:{title:"集合提醒"}});
  detail("D06",{voteIndex:1},"submitVote",{...joined,poll});
  detail("D07",{},"已投票",{...joined,poll:{...poll,choice:1}});
  detail("D08",{},"投票已截止",{poll:{...poll,closed:true}});
  detail("D09",{sheet:"people"},"6 / 12 人",{participants:people.slice(1)});
  edit("D10",{sheet:"locked"},"已有签到记录");
  detail("D11",{sheet:"people",isAdmin:true},"撤销签到",{...running,participants:[{...people[1],checkedInAt:"16:38"}]});
  detail("E01",{},"立即报名");
  detail("E02",confirm("登录后继续"),"登录后继续");
  detail("E03",{showSignupProfileModal:true},"保存并继续");
  detail("E04",confirm("暂无报名权限"),"暂无报名权限");
  detail("E05",signup,"选择报名项目");
  detail("E06",selected,"已选 2 项");
  detail("E07",receipt,"返回活动",joined);
  detail("E08",{},"我的报名",joined);
  detail("E09",{...selected,changing:true},"保存修改",joined);
  detail("E10",confirm("退出本人报名"),"退出本人报名",joined);
  detail("E11",{sheet:"people"},"参与人员");
  detail("F01",{},"已满员",{maxParticipants:7});
  detail("F02",{sheet:"wait"},"前面还有 2 人",{maxParticipants:7,waitPosition:3});
  detail("F03",{...signup,signupHint:"余位刚刚变化"},"余位刚刚变化");
  detail("F04",{primaryActionLabel:"去签到"},"去签到",running);
  for(const [code,locationState,text] of [["F05","ready","确认签到"],["F06","denied","前往设置"],
    ["F07","far","重新定位"],["F08","success","已记录本次到场"]]) add(code,"checkin_map",{locationState},text);
  detail("F09",{},"已签到",{...running,hasCheckedIn:true});
  detail("F10",{...selected,changing:true,signupSelection:[2]},"已选 1 项",joined);
  detail("F11",{},"我的报名",{...joined,subItems:joined.subItems.slice(1)});
  detail("G01",{album},"到场率",end);
  detail("G02",{sheet:"people"},"到场明细",end);
  detail("G03",manager,"再办一次",end);
  detail("G04",confirm("再办一次"),"再办一次",end);
  detail("G05",{},"发起人已取消",{status:"已取消"});
  detail("G06",{},"本次活动流局",{status:"已流局"});
  detail("G07",{album:[]},"还没有活动记忆",end);
  add("G08","activity_detail",{loading:true,activity:null},"qaActivityDetailSkeleton");
  add("G09","activity_detail",{loadError:"网络异常",activity:null},"重新加载");
  detail("G10",{},"集合地点待定",{locationName:""});
  detail("G11",{sheet:"people"},"签到台",running);
  detail("H01",{album,albumOpen:true},"moment-large",end);
  add("H02","memory_detail",{memory:{},index:0,viewerMedia:[{id:1,kind:"image",url:"lake-images.jpg"}]},"memory-photo");
  const post = (code,data,expected) => add(code,"memory_create",{files:[],activityName:activity.name,...data},expected);
  post("H03",{},"照片与视频");
  post("H04",{mediaPicker:true},"拍摄照片或视频");
  post("H05",{files:[{id:1,uploadState:"uploading",uploadProgress:53}]},"上传中 53%");
  post("H06",{receipt:true},"已提交审核");
  add("H07","memory_review",{status:"pending",items:[{id:1,status:"pending"}]},"不通过");
  add("H08","memory_detail",{selectionOpen:true,admin:true,selected:[1],memory:{status:"pending",media:album}},"选择发布内容");
  detail("H09",{album},"已分享 1 个瞬间",end);
  post("H10",{files:[{id:1,uploadState:"failed"}]},"失败");
  post("H11",{files:[{id:1,kind:"video",durationLabel:"00:12"}]},"00:12");
  return cases;
}
module.exports = screens;
