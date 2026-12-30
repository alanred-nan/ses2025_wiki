PRAGMA defer_foreign_keys=TRUE;
CREATE TABLE biographies (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  title      TEXT NOT NULL,
  content    TEXT NOT NULL DEFAULT '',
  author_id  INTEGER NOT NULL REFERENCES users(id),
  visibility TEXT NOT NULL DEFAULT 'public'
             CHECK (visibility IN ('public','internal','admin_only')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
INSERT INTO "biographies" ("id","title","content","author_id","visibility","created_at","updated_at") VALUES(1,'史记本传',replace('# 史记本传（喜欢cz版）\n---\n`2025/09` |《史记》正式开始撰写，旨在记录年纪内发生的大事\n\n`2025 学年` |《史记》采用订阅制度，一度用户达10余人\n\n`2026/5` |*创编纪传栏目*\n\n`2026/11` |与4班记录人员交流、学习\n\n`2026/12/12` |《史记》正式上线 [扎啤空降](history.alanredclx.top)','\n',char(10)),2,'public','2026-12-12 02:24:19','2026-12-29 05:33:51');
CREATE TABLE event_records (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  title      TEXT NOT NULL,
  content    TEXT NOT NULL DEFAULT '',
  author_id  INTEGER NOT NULL REFERENCES users(id),
  visibility TEXT NOT NULL DEFAULT 'public'
             CHECK (visibility IN ('public','internal','admin_only')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE posts (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER NOT NULL REFERENCES users(id),
  content    TEXT NOT NULL
             CHECK (length(content) > 0 AND length(content) <= 2000),
  is_hidden  INTEGER NOT NULL DEFAULT 0 CHECK (is_hidden IN (0,1)),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
INSERT INTO "posts" ("id","user_id","content","is_hidden","created_at") VALUES(1,2,replace('《史记》--班级共同记录平台今日上线了！！！\n---\n欢迎大家在此上传班级内的历史事件，共同建造和谐、富有意义的年级讨论氛围！！！','\n',char(10)),0,'2026-12-12 02:11:50');
INSERT INTO "posts" ("id","user_id","content","is_hidden","created_at") VALUES(2,2,'asa',1,'2026-12-12 02:21:10');
INSERT INTO "posts" ("id","user_id","content","is_hidden","created_at") VALUES(3,2,replace('来说说这个周末你们班的作业情况~\n- 有什么作业呢喵。\n- 什么时候做完啦。\n（2026/12/12-2026/12/13）','\n',char(10)),1,'2026-12-12 08:24:45');
INSERT INTO "posts" ("id","user_id","content","is_hidden","created_at") VALUES(4,12,'imgay',1,'2026-12-14 04:53:03');
INSERT INTO "posts" ("id","user_id","content","is_hidden","created_at") VALUES(5,13,'im llama',0,'2026-12-14 05:30:02');
INSERT INTO "posts" ("id","user_id","content","is_hidden","created_at") VALUES(6,14,'Imgay',0,'2026-12-23 04:48:55');
INSERT INTO "posts" ("id","user_id","content","is_hidden","created_at") VALUES(7,14,'滚木',0,'2026-12-23 04:49:02');
INSERT INTO "posts" ("id","user_id","content","is_hidden","created_at") VALUES(8,14,'我是z''t''q',0,'2026-12-23 04:56:44');
INSERT INTO "posts" ("id","user_id","content","is_hidden","created_at") VALUES(9,16,'NYZ美丽善良帅气大方可以将我设为共创者吗',0,'2026-12-26 09:32:08');
INSERT INTO "posts" ("id","user_id","content","is_hidden","created_at") VALUES(10,13,'我是滚木的扎啤是不是呀',0,'2026-12-28 05:28:35');
INSERT INTO "posts" ("id","user_id","content","is_hidden","created_at") VALUES(11,17,'gunmu',0,'2026-12-28 05:30:36');
INSERT INTO "posts" ("id","user_id","content","is_hidden","created_at") VALUES(12,17,'冰冰冰冰冻罗非鱼',0,'2026-12-29 07:18:22');
INSERT INTO "posts" ("id","user_id","content","is_hidden","created_at") VALUES(13,17,'贴在一起',0,'2026-12-29 07:18:47');
CREATE TABLE post_replies (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  post_id    INTEGER NOT NULL REFERENCES posts(id),
  user_id    INTEGER NOT NULL REFERENCES users(id),
  content    TEXT NOT NULL
             CHECK (length(content) > 0 AND length(content) <= 500),
  is_hidden  INTEGER NOT NULL DEFAULT 0 CHECK (is_hidden IN (0,1)),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
INSERT INTO "post_replies" ("id","post_id","user_id","content","is_hidden","created_at") VALUES(1,3,2,replace('我来开个头喵~\n二班A班：\n语文：练习卷+《愚公移山》预习\n数学：7道题。。。\n英语：YKYL+ssp-B3B4+默写本订正\n化学：卷子x1','\n',char(10)),0,'2026-12-12 08:28:11');
INSERT INTO "post_replies" ("id","post_id","user_id","content","is_hidden","created_at") VALUES(2,6,15,'我也是',1,'2026-12-23 04:51:26');
INSERT INTO "post_replies" ("id","post_id","user_id","content","is_hidden","created_at") VALUES(3,1,16,'NYZ美丽善良帅气大方可以将我设为共创者吗',1,'2026-12-27 00:10:34');
INSERT INTO "post_replies" ("id","post_id","user_id","content","is_hidden","created_at") VALUES(4,11,13,'zhapi',0,'2026-12-28 05:31:21');
INSERT INTO "post_replies" ("id","post_id","user_id","content","is_hidden","created_at") VALUES(5,10,13,'是呀',0,'2026-12-28 05:32:34');
INSERT INTO "post_replies" ("id","post_id","user_id","content","is_hidden","created_at") VALUES(6,10,13,'是呀是呀是呀是呀是呀是呀是呀是呀！',0,'2026-12-28 05:32:45');
INSERT INTO "post_replies" ("id","post_id","user_id","content","is_hidden","created_at") VALUES(7,6,17,'我也是',0,'2026-12-30 04:52:29');
INSERT INTO "post_replies" ("id","post_id","user_id","content","is_hidden","created_at") VALUES(8,9,2,'ok,已设',0,'2026-12-30 09:43:58');
INSERT INTO "post_replies" ("id","post_id","user_id","content","is_hidden","created_at") VALUES(9,8,2,'？',0,'2026-12-30 09:44:06');
CREATE TABLE post_hidden_users (
  post_id    INTEGER NOT NULL REFERENCES posts(id),
  user_id    INTEGER NOT NULL REFERENCES users(id),
  hidden_at  TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (post_id, user_id)
);
CREATE TABLE reply_hidden_users (
  reply_id   INTEGER NOT NULL REFERENCES post_replies(id),
  user_id    INTEGER NOT NULL REFERENCES users(id),
  hidden_at  TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (reply_id, user_id)
);
CREATE TABLE IF NOT EXISTS "d1_migrations"(
		id         INTEGER PRIMARY KEY AUTOINCREMENT,
		name       TEXT UNIQUE,
		applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL
);
INSERT INTO "d1_migrations" ("id","name","applied_at") VALUES(1,'0001_post_hidden_users.sql','2026-12-12 05:15:49');
INSERT INTO "d1_migrations" ("id","name","applied_at") VALUES(2,'0002_token_version_and_revisions.sql','2026-12-12 05:15:50');
INSERT INTO "d1_migrations" ("id","name","applied_at") VALUES(3,'0003_content_hidden_users.sql','2026-12-12 05:33:49');
INSERT INTO "d1_migrations" ("id","name","applied_at") VALUES(4,'0004_user_nickname.sql','2026-12-12 07:50:10');
INSERT INTO "d1_migrations" ("id","name","applied_at") VALUES(5,'0005_feedbacks.sql','2026-12-12 08:36:12');
INSERT INTO "d1_migrations" ("id","name","applied_at") VALUES(6,'0006_users_username.sql','2026-12-16 09:58:36');
INSERT INTO "d1_migrations" ("id","name","applied_at") VALUES(7,'0007_news_time_label.sql','2026-12-16 09:58:37');
INSERT INTO "d1_migrations" ("id","name","applied_at") VALUES(8,'0008_news_sort_position.sql','2026-12-16 10:31:19');
INSERT INTO "d1_migrations" ("id","name","applied_at") VALUES(9,'0009_news_sort_position_allow_zero.sql','2026-12-16 10:45:19');
INSERT INTO "d1_migrations" ("id","name","applied_at") VALUES(10,'0010_news_time_mode.sql','2026-12-21 11:18:46');
INSERT INTO "d1_migrations" ("id","name","applied_at") VALUES(11,'0011_news_date_range.sql','2026-12-21 11:18:48');
INSERT INTO "d1_migrations" ("id","name","applied_at") VALUES(12,'0011_remove_news_sort_position.sql','2026-12-28 10:57:13');
CREATE TABLE revisions (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  type        TEXT NOT NULL CHECK (type IN ('news','biographies','events')),
  content_id  INTEGER NOT NULL,
  title       TEXT,                                   -- news 无标题，为 NULL
  content     TEXT NOT NULL,
  author_id   INTEGER NOT NULL REFERENCES users(id),  -- **执行编辑的人**，非原作者
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
INSERT INTO "revisions" ("id","type","content_id","title","content","author_id","created_at") VALUES(1,'biographies',1,'史记本传','',2,'2026-12-12 05:28:45');
INSERT INTO "revisions" ("id","type","content_id","title","content","author_id","created_at") VALUES(2,'biographies',1,'史记本传',replace('# 史记本传\n---\n`2025/09` |《史记》正式开始撰写，旨在记录年纪内发生的大事\n\n`2025 学年` |《史记》采用订阅制度，一度用户达10余人\n\n`2026/5` |*创编纪传栏目*\n\n`2026/11` |与4班记录人员交流、学习\n\n`2026/12/12` |《史记》正式上线**history.alanredclx.top**\n \n\n\n','\n',char(10)),2,'2026-12-12 05:29:04');
INSERT INTO "revisions" ("id","type","content_id","title","content","author_id","created_at") VALUES(3,'biographies',1,'史记本传',replace('# 史记本传\n---\n`2025/09` |《史记》正式开始撰写，旨在记录年纪内发生的大事\n\n`2025 学年` |《史记》采用订阅制度，一度用户达10余人\n\n`2026/5` |*创编纪传栏目*\n\n`2026/11` |与4班记录人员交流、学习\n\n`2026/12/12` |《史记》正式上线**history.alanredclx.top**\n \n\n$dsd()$ \n','\n',char(10)),2,'2026-12-12 05:30:10');
INSERT INTO "revisions" ("id","type","content_id","title","content","author_id","created_at") VALUES(4,'biographies',1,'史记本传',replace('# 史记本传\n---\n`2025/09` |《史记》正式开始撰写，旨在记录年纪内发生的大事\n\n`2025 学年` |《史记》采用订阅制度，一度用户达10余人\n\n`2026/5` |*创编纪传栏目*\n\n`2026/11` |与4班记录人员交流、学习\n\n`2026/12/12` |《史记》正式上线**history.alanredclx.top**\n \n|  表头   | 表头  |\n|  ----  | ----  |\n| 单元格  | 单元格 |\n| 单元格  | 单元格 |','\n',char(10)),2,'2026-12-12 05:31:19');
INSERT INTO "revisions" ("id","type","content_id","title","content","author_id","created_at") VALUES(5,'biographies',1,'史记本传',replace('# 史记本传\n---\n`2025/09` |《史记》正式开始撰写，旨在记录年纪内发生的大事\n\n`2025 学年` |《史记》采用订阅制度，一度用户达10余人\n\n`2026/5` |*创编纪传栏目*\n\n`2026/11` |与4班记录人员交流、学习\n\n`2026/12/12` |《史记》正式上线**history.alanredclx.top**\n ','\n',char(10)),2,'2026-12-12 05:34:57');
INSERT INTO "revisions" ("id","type","content_id","title","content","author_id","created_at") VALUES(6,'news',2,NULL,replace('普专提中二入类互相在**“混乱的中二”**改备注名。\n“霸道cz狠狠爱”\n“结庐东南山”','\n',char(10)),2,'2026-12-12 06:23:21');
INSERT INTO "revisions" ("id","type","content_id","title","content","author_id","created_at") VALUES(7,'news',7,NULL,replace('中一“一站到底”系列活动举行\n分为抽题+必答题+抢答题3个环节\n（有效激化班级矛盾（bushi））','\n',char(10)),2,'2026-12-16 10:26:12');
INSERT INTO "revisions" ("id","type","content_id","title","content","author_id","created_at") VALUES(8,'news',6,NULL,'二25&22因打游戏得到一张违纪单',2,'2026-12-16 10:33:24');
INSERT INTO "revisions" ("id","type","content_id","title","content","author_id","created_at") VALUES(9,'news',7,NULL,replace('中一“一站到底”系列活动举行\n分为抽题+必答题+抢答题3个环节\n（有效激化班级矛盾（bushi））','\n',char(10)),2,'2026-12-16 10:37:34');
INSERT INTO "revisions" ("id","type","content_id","title","content","author_id","created_at") VALUES(10,'news',7,NULL,replace('中一“一站到底”系列活动举行\n分为抽题+必答题+抢答题3个环节\n（有效激化班级矛盾（bushi））','\n',char(10)),2,'2026-12-16 10:37:44');
INSERT INTO "revisions" ("id","type","content_id","title","content","author_id","created_at") VALUES(11,'news',7,NULL,replace('中一“一站到底”系列活动举行\n分为抽题+必答题+抢答题3个环节\n（有效激化班级矛盾（bushi））','\n',char(10)),2,'2026-12-16 10:40:31');
INSERT INTO "revisions" ("id","type","content_id","title","content","author_id","created_at") VALUES(12,'news',7,NULL,replace('中一“一站到底”系列活动举行\n分为抽题+必答题+抢答题3个环节\n（有效激化班级矛盾（bushi））','\n',char(10)),2,'2026-12-16 10:40:46');
INSERT INTO "revisions" ("id","type","content_id","title","content","author_id","created_at") VALUES(13,'news',7,NULL,replace('中一“一站到底”系列活动举行\n分为抽题+必答题+抢答题3个环节\n（有效激化班级矛盾（bushi））','\n',char(10)),2,'2026-12-16 10:49:16');
INSERT INTO "revisions" ("id","type","content_id","title","content","author_id","created_at") VALUES(14,'news',12,NULL,'aasa',2,'2026-12-16 11:00:49');
INSERT INTO "revisions" ("id","type","content_id","title","content","author_id","created_at") VALUES(15,'news',11,NULL,'a',2,'2026-12-16 11:00:52');
INSERT INTO "revisions" ("id","type","content_id","title","content","author_id","created_at") VALUES(16,'news',7,NULL,replace('中一“一站到底”系列活动举行\n分为抽题+必答题+抢答题3个环节\n（有效激化班级矛盾（bushi））','\n',char(10)),2,'2026-12-16 11:21:11');
INSERT INTO "revisions" ("id","type","content_id","title","content","author_id","created_at") VALUES(17,'news',7,NULL,replace('中一“一站到底”系列活动举行\n分为抽题+必答题+抢答题3个环节\n（有效激化班级矛盾（bushi））','\n',char(10)),2,'2026-12-16 11:21:33');
INSERT INTO "revisions" ("id","type","content_id","title","content","author_id","created_at") VALUES(18,'news',7,NULL,replace('中一“一站到底”系列活动举行\n分为抽题+必答题+抢答题3个环节\n（有效激化班级矛盾（bushi））','\n',char(10)),2,'2026-12-16 11:21:43');
INSERT INTO "revisions" ("id","type","content_id","title","content","author_id","created_at") VALUES(19,'news',13,NULL,replace('一些同学用泡沫塑料条拔河。。。\n如图：\n      ooo------ooo\n=> ooo----ooo -- (断了)\n=> ooo---ooo  -- - （又断了）\n=> ooo-ooo -- -- - （断得不能再duan了）','\n',char(10)),2,'2026-12-16 11:21:50');
INSERT INTO "revisions" ("id","type","content_id","title","content","author_id","created_at") VALUES(20,'news',14,NULL,'hiih',2,'2026-12-21 11:19:56');
INSERT INTO "revisions" ("id","type","content_id","title","content","author_id","created_at") VALUES(21,'news',3,NULL,'Coookie 被jc(即账号被他人恶意操作导致被平台禁言)后，机房开始了互相jc大战',2,'2026-12-21 11:20:08');
INSERT INTO "revisions" ("id","type","content_id","title","content","author_id","created_at") VALUES(22,'news',14,NULL,'hiih',2,'2026-12-21 11:20:20');
INSERT INTO "revisions" ("id","type","content_id","title","content","author_id","created_at") VALUES(23,'news',14,NULL,'hiih',2,'2026-12-21 11:20:26');
INSERT INTO "revisions" ("id","type","content_id","title","content","author_id","created_at") VALUES(24,'biographies',1,'史记本传',replace('# 史记本传\n---\n`2025/09` |《史记》正式开始撰写，旨在记录年纪内发生的大事\n\n`2025 学年` |《史记》采用订阅制度，一度用户达10余人\n\n`2026/5` |*创编纪传栏目*\n\n`2026/11` |与4班记录人员交流、学习\n\n`2026/12/12` |《史记》正式上线**history.alanredclx.top**\n ','\n',char(10)),2,'2026-12-29 05:31:34');
INSERT INTO "revisions" ("id","type","content_id","title","content","author_id","created_at") VALUES(25,'biographies',1,'史记本传',replace('# 史记本传（喜欢cz版）\n---\n`2025/09` |《史记》正式开始撰写，旨在记录年纪内发生的大事\n\n`2025 学年` |《史记》采用订阅制度，一度用户达10余人\n\n`2026/5` |*创编纪传栏目*\n\n`2026/11` |与4班记录人员交流、学习\n\n`2026/12/12` |《史记》正式上线**history.alanredclx.top**\n ','\n',char(10)),2,'2026-12-29 05:33:10');
INSERT INTO "revisions" ("id","type","content_id","title","content","author_id","created_at") VALUES(26,'biographies',1,'史记本传',replace('# 史记本传（喜欢cz版）\n---\n`2025/09` |《史记》正式开始撰写，旨在记录年纪内发生的大事\n\n`2025 学年` |《史记》采用订阅制度，一度用户达10余人\n\n`2026/5` |*创编纪传栏目*\n\n`2026/11` |与4班记录人员交流、学习\n\n`2026/12/12` |《史记》正式上线 (扎啤空降)[history.alanredclx.top] ','\n',char(10)),2,'2026-12-29 05:33:51');
INSERT INTO "revisions" ("id","type","content_id","title","content","author_id","created_at") VALUES(27,'events',1,'扎啤','我是',2,'2026-12-30 09:43:38');
CREATE TABLE content_hidden_users (
  type        TEXT NOT NULL CHECK (type IN ('news','biographies','events')),
  content_id  INTEGER NOT NULL,
  user_id     INTEGER NOT NULL REFERENCES users(id),
  hidden_at   TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (type, content_id, user_id)
);
CREATE TABLE feedbacks (   id          INTEGER PRIMARY KEY AUTOINCREMENT,   user_id     INTEGER NOT NULL REFERENCES users(id),   content     TEXT NOT NULL               CHECK (length(content) > 0 AND length(content) <= 1000),   is_resolved INTEGER NOT NULL DEFAULT 0 CHECK (is_resolved IN (0,1)),   created_at  TEXT NOT NULL DEFAULT (datetime('now')),   resolved_at TEXT );
INSERT INTO "feedbacks" ("id","user_id","content","is_resolved","created_at","resolved_at") VALUES(1,2,'hhh',1,'2026-12-12 08:19:39','2026-12-12 08:19:44');
CREATE TABLE IF NOT EXISTS "users" (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  username      TEXT NOT NULL COLLATE NOCASE
                CHECK (length(username) BETWEEN 3 AND 32),
  password_hash TEXT NOT NULL,
  role          TEXT NOT NULL DEFAULT 'read-only'
                CHECK (role IN ('admin','co-creator','read-only')),
  -- token_version（W8）：role 变更时 +1，旧 token 里的 tv 对不上就作废。
  token_version INTEGER NOT NULL DEFAULT 0,
  -- nickname（契约 §3.3.1）：对外展示名。可空 —— 空则回退为用户名。
  -- **不要求唯一**：班级场景重名很正常，强行唯一会把用户拦在注册之外。
  nickname      TEXT CHECK (nickname IS NULL OR length(nickname) BETWEEN 1 AND 20),
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);
INSERT INTO "users" ("id","username","password_hash","role","token_version","nickname","created_at") VALUES(1,'admin','pbkdf2$100000$yrk8N6RydQytnFRdUMq3ZA$fM8kRUiprkTtlGjkeMd026n2286SQ2s3Date-OFhcjE','admin',0,NULL,'2026-12-09 11:02:58');
INSERT INTO "users" ("id","username","password_hash","role","token_version","nickname","created_at") VALUES(2,'alanred-nan','pbkdf2$100000$KCvK9YHCOFoAv8rRT5VGiw$KCynJCP9ZkABWR6qtflbzmHqEjFucHT1_jxj-g1TZ_c','admin',0,'alanred-nyz','2026-12-12 01:24:19');
INSERT INTO "users" ("id","username","password_hash","role","token_version","nickname","created_at") VALUES(4,'test','pbkdf2$100000$S9xA2WSOmtKfc95PuuTdBw$2tmz_oyQSQqTIf8Va876I4LzicM2yTRi5XaLPAX7VGE','read-only',1,NULL,'2026-12-12 02:33:37');
INSERT INTO "users" ("id","username","password_hash","role","token_version","nickname","created_at") VALUES(5,'probe-1797052160','pbkdf2$100000$wNUJCyypjzsWhZ2YyHI86g$KoJMi1qVtD0A3oKTMArQey6-ihdLrgA6bCEvONdwVbk','read-only',0,NULL,'2026-12-12 05:08:55');
INSERT INTO "users" ("id","username","password_hash","role","token_version","nickname","created_at") VALUES(6,'p2-1797052237','pbkdf2$100000$2DnMd4YR8TW7rFBZPkNJfA$JsoLxWCd7lAPdidqUyish-2NYbbG39AFu-2OFkwEQ68','read-only',0,NULL,'2026-12-12 05:10:10');
INSERT INTO "users" ("id","username","password_hash","role","token_version","nickname","created_at") VALUES(7,'lzh0012023','pbkdf2$100000$9AqnMFvmf8tyM0cEcJ778g$HdD9M2YZCi9HPMaV3h3o1-9WKbcp6elOfLaibgM6wHQ','co-creator',1,NULL,'2026-12-12 05:17:50');
INSERT INTO "users" ("id","username","password_hash","role","token_version","nickname","created_at") VALUES(8,'probe-nk-1797061999','pbkdf2$100000$k18DcjdjQXFmj5ARluk6lA$gADn8jB7DfuLmI6jPuvAQdLQwMsuoqaI6zcRDnjuyD4','read-only',0,NULL,'2026-12-12 07:53:03');
INSERT INTO "users" ("id","username","password_hash","role","token_version","nickname","created_at") VALUES(9,'nyz-alanred','pbkdf2$100000$cOAOwb9_hJ0s_ksUJHzwwA$VdRCcwRoYOc519_ZxvizDJt2fzhtRairEBuDFVW7r8c','co-creator',1,NULL,'2026-12-12 08:43:20');
INSERT INTO "users" ("id","username","password_hash","role","token_version","nickname","created_at") VALUES(10,'chemistryer','pbkdf2$100000$bJ6STsuTn2Bop0GEKOliqQ$hG676BhI7LUfX88uqjC1JX0gIie5ooLJJhvV2Olmjvw','co-creator',1,'chemistryer','2026-12-14 04:40:01');
INSERT INTO "users" ("id","username","password_hash","role","token_version","nickname","created_at") VALUES(11,'u_11','pbkdf2$100000$IdShsUOQiBMTbnsL2hrHsw$7UegvS4X6W8pC_Go2YuyRL8gNrWei5xekSvh935_Vbc','co-creator',1,NULL,'2026-12-14 04:44:10');
INSERT INTO "users" ("id","username","password_hash","role","token_version","nickname","created_at") VALUES(12,'lililizhi67','pbkdf2$100000$yeWtiRuot9DBnFmHaSiHcQ$6Poa-Ikuu7tBZ6SGw6yADaBE4wlfPlVBFMxMSbi6b-o','co-creator',1,NULL,'2026-12-14 04:46:45');
INSERT INTO "users" ("id","username","password_hash","role","token_version","nickname","created_at") VALUES(13,'sabenm2025','pbkdf2$100000$AVbnJWl6qN6krAQThK_N_Q$-IsYIzjKDpiBtM5OnXkxn8EYFl3za9TDbSYrPr_rbbY','co-creator',1,'leg_llama_tv','2026-12-14 05:29:42');
INSERT INTO "users" ("id","username","password_hash","role","token_version","nickname","created_at") VALUES(14,'GayGayGay','pbkdf2$100000$RxhELqmVpI36zQOpGX0R_A$7t4KxBt_mRG8DUcqGXgwU3e525U8YYG1MdCeRfPjPcc','co-creator',5,'woshizhapi','2026-12-23 04:47:08');
INSERT INTO "users" ("id","username","password_hash","role","token_version","nickname","created_at") VALUES(15,'scl2014','pbkdf2$100000$CxHKNBicxQyiKqOmaD-BNw$_awV8c4DbAYQFY07cYjzerV0Syjqmq0ovEbax-AIwg4','co-creator',1,NULL,'2026-12-23 04:49:42');
INSERT INTO "users" ("id","username","password_hash","role","token_version","nickname","created_at") VALUES(16,'HenryLin11','pbkdf2$100000$6fHar8NkY2ak24Opb05J6g$hHK7OfrxJKnCe1O9wwvW884EEIbXPlb22JhRpMP5Ku4','admin',2,NULL,'2026-12-26 09:31:02');
INSERT INTO "users" ("id","username","password_hash","role","token_version","nickname","created_at") VALUES(17,'cat','pbkdf2$100000$XWgvzZVxY20A_P9hHQ-OYQ$kdUdNLRn3YHsL_zcrbjTbh4AiAMBZFmfa3BUooB_27U','co-creator',1,'zhapi','2026-12-28 05:29:41');
CREATE TABLE IF NOT EXISTS "news_events" (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  time          TEXT NOT NULL,
  time_mode     TEXT NOT NULL DEFAULT 'exact'
                CHECK (time_mode IN ('exact', 'day', 'range')),
  range_end     TEXT,
  time_label    TEXT CHECK (time_label IS NULL OR length(time_label) BETWEEN 1 AND 50),
  location      TEXT,
  content       TEXT NOT NULL,
  author_id     INTEGER NOT NULL REFERENCES users(id),
  visibility    TEXT NOT NULL DEFAULT 'public'
                CHECK (visibility IN ('public', 'internal', 'admin_only')),
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);
INSERT INTO "news_events" ("id","time","time_mode","range_end","time_label","location","content","author_id","visibility","created_at") VALUES(1,'2026-12-12T00:00:00.000Z','day',NULL,NULL,NULL,'《史记》（made by nyz）--班级共同记录平台今日上线了！！！',2,'public','2026-12-12 02:13:12');
INSERT INTO "news_events" ("id","time","time_mode","range_end","time_label","location","content","author_id","visibility","created_at") VALUES(2,'2026-12-12T00:00:00.000Z','day',NULL,NULL,'SES NOIP普专提机房',replace('普专提中二入类互相在“混乱的中二“改备注名。\n“霸道cz狠狠爱”\n“结庐东南山”','\n',char(10)),2,'public','2026-12-12 06:22:55');
INSERT INTO "news_events" ("id","time","time_mode","range_end","time_label","location","content","author_id","visibility","created_at") VALUES(3,'2026-12-12T00:00:00.000Z','day',NULL,NULL,'SES NOIP普专提机房','Coookie 被jc(即账号被他人恶意操作导致被平台禁言)后，机房开始了互相jc大战',2,'public','2026-12-12 06:26:10');
INSERT INTO "news_events" ("id","time","time_mode","range_end","time_label","location","content","author_id","visibility","created_at") VALUES(4,'2025-09-29T00:00:00.000Z','day',NULL,NULL,'2班','"si hao ****" 成为一句“佳话”',2,'public','2026-12-16 10:19:42');
INSERT INTO "news_events" ("id","time","time_mode","range_end","time_label","location","content","author_id","visibility","created_at") VALUES(5,'2025-09-29T00:00:00.000Z','day',NULL,NULL,'2班教室',replace('举行了“摸高大赛”\n即 把磁铁扔至白板上端->试图去够到磁铁->再次扔磁铁','\n',char(10)),2,'public','2026-12-16 10:22:15');
INSERT INTO "news_events" ("id","time","time_mode","range_end","time_label","location","content","author_id","visibility","created_at") VALUES(6,'2026-10-09T00:00:00.000Z','day',NULL,NULL,'机房，2班','二25&22因打游戏得到一张违纪单',2,'public','2026-12-16 10:23:27');
INSERT INTO "news_events" ("id","time","time_mode","range_end","time_label","location","content","author_id","visibility","created_at") VALUES(7,'2025-10-19T00:00:00.000Z','day',NULL,'班会课','报告厅',replace('中一“一站到底”系列活动举行\n分为抽题+必答题+抢答题3个环节\n（有效激化班级矛盾（bushi））','\n',char(10)),2,'public','2026-12-16 10:25:52');
INSERT INTO "news_events" ("id","time","time_mode","range_end","time_label","location","content","author_id","visibility","created_at") VALUES(8,'2025-10-15T00:00:00.000Z','day',NULL,NULL,'食堂','二楼只有8号打饭点正常工作，食量陷入危机。。。',2,'public','2026-12-16 10:31:42');
INSERT INTO "news_events" ("id","time","time_mode","range_end","time_label","location","content","author_id","visibility","created_at") VALUES(9,'2025-10-15T00:00:00.000Z','day',NULL,NULL,'2班','为争夺 二34 的曲棍球杆而“举行了拔河比赛”',2,'public','2026-12-16 10:32:51');
INSERT INTO "news_events" ("id","time","time_mode","range_end","time_label","location","content","author_id","visibility","created_at") VALUES(10,'2025-10-15T00:00:00.000Z','day',NULL,NULL,'2班',replace('CAI dis 二9&二36\n[info&reason] 在中一，二班入如果忘记翻椅子的话，椅子是会被收走的哟','\n',char(10)),2,'public','2026-12-16 10:52:06');
INSERT INTO "news_events" ("id","time","time_mode","range_end","time_label","location","content","author_id","visibility","created_at") VALUES(13,'2026-12-11T00:00:00.000Z','day',NULL,NULL,'2班',replace('一些同学用泡沫塑料条拔河。。。\n如图：\n      ooo------ooo\n=> ooo----ooo -- (断了)\n=> ooo---ooo  -- - （又断了）\n=> ooo-ooo -- -- - （断得不能再duan了）','\n',char(10)),2,'public','2026-12-16 11:03:53');
INSERT INTO "news_events" ("id","time","time_mode","range_end","time_label","location","content","author_id","visibility","created_at") VALUES(14,'2026-12-24T00:00:00.000Z','day',NULL,'中午','二班教室','31为书包柜添加“Merry Christmas"纸条 owo',2,'public','2026-12-29 05:12:52');
INSERT INTO "news_events" ("id","time","time_mode","range_end","time_label","location","content","author_id","visibility","created_at") VALUES(15,'2026-12-24T00:00:00.000Z','day',NULL,'地理','二班','”如何解决矿产资源依赖进口的问题？“ 成立中华**第三*国”',2,'public','2026-12-29 05:16:04');
INSERT INTO "news_events" ("id","time","time_mode","range_end","time_label","location","content","author_id","visibility","created_at") VALUES(16,'2026-12-24T07:25:00.000Z','exact',NULL,NULL,NULL,'AK-IOI竞赛（摇晃均匀）',2,'public','2026-12-29 05:27:22');
INSERT INTO "news_events" ("id","time","time_mode","range_end","time_label","location","content","author_id","visibility","created_at") VALUES(17,'2026-12-29T07:14:00.000Z','exact',NULL,NULL,'教室内','拍手者，十一人也，nyz，cz之追求者也。',2,'public','2026-12-29 07:15:30');
DELETE FROM sqlite_sequence;
INSERT INTO "sqlite_sequence" ("name","seq") VALUES('posts',13);
INSERT INTO "sqlite_sequence" ("name","seq") VALUES('biographies',1);
INSERT INTO "sqlite_sequence" ("name","seq") VALUES('d1_migrations',12);
INSERT INTO "sqlite_sequence" ("name","seq") VALUES('revisions',27);
INSERT INTO "sqlite_sequence" ("name","seq") VALUES('feedbacks',1);
INSERT INTO "sqlite_sequence" ("name","seq") VALUES('post_replies',9);
INSERT INTO "sqlite_sequence" ("name","seq") VALUES('users',17);
INSERT INTO "sqlite_sequence" ("name","seq") VALUES('news_events',17);
INSERT INTO "sqlite_sequence" ("name","seq") VALUES('event_records',1);
CREATE INDEX idx_bio_visibility ON biographies(visibility);
CREATE INDEX idx_bio_created    ON biographies(created_at DESC);
CREATE INDEX idx_event_visibility ON event_records(visibility);
CREATE INDEX idx_event_created    ON event_records(created_at DESC);
CREATE INDEX idx_posts_user_day ON posts(user_id, created_at);
CREATE INDEX idx_posts_created  ON posts(created_at DESC, id DESC);
CREATE INDEX idx_replies_post    ON post_replies(post_id, created_at, id);
CREATE INDEX idx_replies_created ON post_replies(created_at DESC);
CREATE INDEX idx_post_hidden_user  ON post_hidden_users(user_id);
CREATE INDEX idx_reply_hidden_user ON reply_hidden_users(user_id);
CREATE INDEX idx_revisions_target
  ON revisions(type, content_id, created_at DESC, id DESC);
CREATE INDEX idx_content_hidden_user
  ON content_hidden_users(type, user_id);
CREATE INDEX idx_content_hidden_target
  ON content_hidden_users(type, content_id);
CREATE INDEX idx_feedbacks_resolved ON feedbacks(is_resolved, created_at DESC, id DESC);
CREATE INDEX idx_feedbacks_created  ON feedbacks(created_at DESC, id DESC);
CREATE UNIQUE INDEX idx_users_username ON users(username);
CREATE INDEX idx_news_created    ON news_events(created_at DESC);
CREATE INDEX idx_news_visibility ON news_events(visibility);
