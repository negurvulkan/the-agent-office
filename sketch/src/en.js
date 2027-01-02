// 英文界面的对照表：左边是代码里 zh`…` 的中文原句，{} 是要填的空；右边是英文，单复数、大小写要变的写成函数。
// 前面带"单子|"这种的，是同一句中文英文要分两种说法，见 lang.js。英文照客户端的原句和口气：句首大写，短，不用感叹号。
const c = (n, one, many = one + 's') => `${n} ${+n === 1 ? one : many}`;                                  // 1 file、3 files
const a = (n, one, many) => (+n === 1 ? `${/^[aeiou]/.test(one) ? 'an' : 'a'} ${one}` : c(n, one, many));      // a file、3 files
const up = s => s[0].toUpperCase() + s.slice(1);
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'], MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export default {
  // 几处一起用的
  '{} 月 {} 日　星期{}': (m, d, w) => `${DAYS['日一二三四五六'.indexOf(w)]}, ${MONTHS[m - 1]} ${d}`,

  // 她干的活怎么写：客户端的原句（client.js）
  '已读取': 'Read', '正在读取': 'Reading', '尝试读取': 'Tried to read', '已创建': 'Created', '正在写入': 'Writing', '尝试创建': 'Tried to write', '已编辑': 'Edited', '正在编辑': 'Editing', '尝试编辑': 'Tried to edit', '已运行': 'Ran',
  '正在运行': 'Running', '尝试运行': 'Tried to run', '已搜索': 'Searched', '正在搜索': 'Searching', '尝试搜索': 'Tried to search', '已获取': 'Fetched', '正在获取': 'Fetching', '尝试获取': 'Tried to fetch', '已更新': 'Updated',
  '正在更新': 'Updating', '已使用': 'Used', '正在使用': 'Using', '数|{} 个文件': n => a(n, 'file'), '数|{} 个命令': n => a(n, 'command'), '数|{} 个子智能体': n => a(n, 'subagent'), '数|{} 个网页': n => a(n, 'page'), '数|代码': 'code',
  '数|文件': 'for files', '数|网页': 'the web', '数|网页 {} 次': 'the web {} times', '已加载工具': 'Loaded tools', '正在加载工具': 'Loading tools', '已停止任务': 'Stopped task', '正在停止任务': 'Stopping task', '已运行工作流': 'Ran workflow',
  '正在运行工作流': 'Running workflow', '已运行技能': 'Ran skill', '正在运行技能': 'Running skill', '已发送文件': 'Sent file', '正在发送文件': 'Sending file', '已发送消息': 'Sent message', '正在发送消息': 'Sending message', '已提出计划': 'Proposed plan',
  '正在提出计划': 'Proposing plan', '未找到工具': 'Found no tools', '已压缩会话': 'Compacted the session', '单|已搜索文件': 'Searched files', '单|正在搜索文件': 'Searching files', '单|已搜索网页': 'Searched web', '单|正在搜索网页': 'Searching web',
  '数|后台命令': 'background command', '数|后台子智能体': 'background subagent', '数|后台工作流': 'background workflow', '数|后台任务': 'background task', '{}失败': w => `${up(w)} failed`, '{}已停止': w => `${up(w)} stopped`,
  '{}已完成': w => `${up(w)} completed`, '尾|已完成': 'completed', '尾|失败': 'failed', '尾|已停止': 'stopped', '{} 个{}': '{} {}', '{} 个{}{}': (n, w, s) => `${c(n, w)} ${s}`,
  '已完成 {} 个{}{}': (n, w, s) => `Finished ${a(n, w)}${s}`, '{} {} 次': '{} {} times', '还有 {} 项操作': n => `and ${c(n, 'more action')}`, '{} 个失败': '{} failed', '{} 个仍在运行': '{} still running',
  '正在运行 {} 个子智能体': n => `Running ${c(n, 'subagent')}`, '（失败 {} 个）': ' ({} failed)', '（失败 {} 个，已停止 {} 个）': ' ({} failed, {} stopped)', '（已停止 {} 个）': ' ({} stopped)', '已提交并推送': 'Committed and pushed',
  '已提交': 'Committed', '已推送': 'Pushed', '已使用 1 个工具': 'Used a tool', '正在使用 1 个工具': 'Using a tool', '已运行 1 次定时检查': 'Ran a scheduled check-in', '已运行 {} 次定时检查': n => `Ran ${a(n, 'scheduled check-in')}`,
  '收到 1 条消息': 'Received a message', '收到 {} 条消息': n => `Received ${a(n, 'message')}`, '收到 {} 的消息': 'Received a message from {}', '已提问': 'Asked', '{} 个问题': n => c(n, 'question'), '{} 个结果': n => c(n, 'result'),
  '无匹配': 'No matches', '失败': 'Failed', '已停止': 'Stopped', '已拒绝': 'Denied', '未批准': 'Not approved', '需要批准': 'Needs approval', '已跳过': 'Skipped', '未回答': 'Not answered', '已更改 {} 个文件': n => `Changed ${a(n, 'file')}`,
  '已创建 {} 个文件': n => `Created ${a(n, 'file')}`, '已编辑 {} 个文件': n => `Edited ${a(n, 'file')}`, '再显示 {} 个': 'Show {} more', '单子|收起': 'Show less', '不保证和客户端显示相同': 'May not match the Claude app', '页|打开页面': 'Opened a page|Opening a page',
  '页|打开标签页': 'Opened tab|Opening tab', '页|关闭标签页': 'Closed tab|Closing tab', '页|查看标签页': 'Checked tabs|Checking tabs', '页|读取页面': 'Read page|Reading page', '页|读取页面文字': 'Read page text|Reading page text',
  '页|在页面上查找': 'Found on page|Finding on page', '页|填写': 'Filled in a field|Filling in a field', '页|运行页面脚本': 'Ran page script|Running page script', '页|读取控制台': 'Read console|Reading console',
  '页|读取网络活动': 'Read network activity|Reading network activity', '页|调整窗口大小': 'Resized browser|Resizing browser', '页|操作页面': 'Interacted with page|Interacting with page',
  '页|读取日志': 'Read server logs|Reading server logs', '页|截取页面': 'Captured page|Capturing page', '页|放大': 'Zoomed in|Zooming in', '页|点击': 'Clicked|Clicking', '页|右键点击': 'Right-clicked|Right-clicking',
  '页|双击': 'Double-clicked|Double-clicking', '页|输入': 'Typed|Typing', '页|按键': 'Pressed key|Pressing key', '页|滚动': 'Scrolled|Scrolling', '页|悬停': 'Hovered|Hovering', '页|拖动': 'Dragged|Dragging',
  '内置浏览器': 'the browser', '终端': 'the terminal', '画图': 'Visualize', '谁|客户端': 'the Claude app', '谁|连接器': 'a connector', '已使用 {}': 'Used {}', '正在使用 {}': 'Using {}',

  // 用时
  '{}秒': '{}s', '{}分钟 {}秒': '{}m {}s', '{}小时 {}分钟': '{}h {}m',

  // 界面：对话、总览、菜单、提示（ui.js）
  '进行中': 'In progress', '已完成': 'Completed', '等待你': 'Needs you', '未查看': 'Unread', '未知': 'Unknown', '体力用完': 'Out of stamina', '未开始': 'Not started', '消息': 'Message', '等待回答': 'Needs your input',
  '等待批准': 'Needs approval', '计划待确认': 'Plan ready for review', '出错': 'Error', '出错停止': 'Hit an error', '空闲': 'Idle', '未连接': 'Not connected', '连接断开': 'Disconnected', '会话已关闭': 'Session closed', '读取中': 'Reading',
  '搜索中': 'Searching', '编辑中': 'Editing', '运行命令中': 'Running a command', '思考中': 'Thinking', '准备中': 'Getting ready', '运行中': 'Running', '网页': 'Web page', '图片': 'Image', '脚本或程序': 'Script or program', '文件夹': 'Folder',
  '视频': 'Video', '音频': 'Audio', '改过的文件': 'Edited file', '便条': 'Note', '停下前写好的': 'Written before she stopped', '文件': 'File', '［图片：{}］': '(Image: {})', '复制': 'Copy', '提问': 'Question', '输出内容清单': 'List of outputs',
  '台上的输出内容': 'Outputs on her desk', '跟 Claude 说话': 'Talk to Antigravity', '跟 {} 说': 'Talk to {}', '智能体名称': 'Agent name', '自动（模型）': 'Auto (Model)', '应用': 'Apply', '默认使用当前模型名称：{}': 'Default uses active model: {}', '全文': 'Full text', '总览': 'Overview', '你回来了': 'Welcome back', '菜单': 'Menu',
  '她有问题要问你，按 {} 过去答': 'She has a question for you. Press {} to answer', '她在等你去客户端批准，按 {} 打开': 'She needs your approval in Claude. Press {} to open it',
  '计划在客户端里等你看，按 {} 去看': 'Her plan is ready in Claude. Press {} to see it', '她还等着你回答，按 {} 回去': 'She’s still waiting for your answer. Press {} to go back', '她在等你：{}': 'She’s waiting for you. {}',
  '过去回答': 'Go answer', '去客户端批准': 'Approve in Claude', '打开': 'Open', '去客户端': 'Go to Claude', '过去看看': 'Go see', '真做的时候会把客户端叫到前面': 'Once connected, this opens Claude',
  '在那边批，这里不替你批': 'You approve it there. Nothing gets approved from here', '点一下画面接着走': 'Click to keep walking', '点一下画面，走进去': 'Click to walk in', 'Esc 打开菜单': 'Esc opens the menu', '隐私遮挡开着': 'Privacy mask is on',
  '还没有会话': 'No session yet', '上下文约 {}%': 'Context ~{}%', '上下文还没读到': 'No context reading yet', '约': '~', '快要压缩了': 'Compacts soon', '已完成，过去看总结': 'Done. Go see the summary', '输出内容 {} 个': n => c(n, 'output'),
  '输出内容新增 {} 个': n => c(n, 'new output'), '从「{}」开出来的': 'Opened from “{}”', '另有 {} 个在等你': '{} more waiting for you', '剩': 'left', '{} 恢复': 'Resets {}', '本周的用完了': 'Out for the week', '到 {}': 'Until {}',
  '不知道几点恢复': 'Reset time unknown', '还没读到': 'No reading yet', '等她回一次话就有': 'Shows once she replies', '本周剩 {}%': '{}% left this week',
  '体力：5 小时额度剩 {}%，{} 恢复；每周剩 {}%': (a, t, b) => `Stamina: ${a}% of the 5-hour limit left${t ? `, resets ${t}` : ''}. Weekly limit: ${typeof b === 'number' ? `${b}% left` : 'unknown'}`,
  '体力用完，{} 恢复': 'Out of stamina, resets {}', '体力用完，不知道几点恢复': 'Out of stamina, reset time unknown', '体力还没读到': 'No stamina reading yet', '{} 米': '{} m', ' 代码 {} 行 ': n => ` (${c(n, 'line')} of code) `,
  '照你当时答的演，不用动手': 'Replaying your answers. Just watch', '：{}': ': {}', '按住 E 看内容': 'Hold E to peek', '按 Enter 立刻交，Esc 反悔': 'Enter to send now, Esc to undo',
  '想选几个都行，选好按 Enter': 'Pick all that apply, then press Enter', '想选几个都行': 'Pick all that apply', '数字键或 W S 选，{} 交给她': 'Number keys or W/S to pick, {} to send', '回看': 'Log', '收起': 'Close', '不写了': 'Back',
  '先等等': 'Not yet', '交给她': 'Send', '就这些（{}）': 'That’s all ({})', '就这些': 'That’s all', '第 {} 题': 'Question {}', '选项': 'Options', '再点取消': 'Click to undo',
  '写给她的话，Enter 加上，Shift+Enter 换行': 'Write to her. Enter to add, Shift+Enter for a new line', '写给她的话，Enter 交出去，Shift+Enter 换行': 'Write to her. Enter to send, Shift+Enter for a new line', '加上': 'Add',
  '自己写': 'Write your own', '交给她了': 'Sent', '等待回答：{} 道题': n => `Needs your input: ${c(n, 'question')}`, '等待回答：{}': 'Needs your input: {}', '等待回答：一件事': 'Needs your input', '你在客户端答了': 'You answered in Claude',
  '这个问题收回了': 'She withdrew the question', '；': '; ', '、': ', ', '{} 道题你都在客户端答了，这道选了': n => `You answered ${n === 2 ? 'both' : `all ${n}`} in Claude. Here you picked`,
  '{} 道题你都在客户端答了，这道写了': n => `You answered ${n === 2 ? 'both' : `all ${n}`} in Claude. Here you wrote`, '你在客户端选了': 'In Claude you picked', '你在客户端写了': 'In Claude you wrote',
  '你写到一半的字还在，按住 Alt 点一下就复制': 'Your draft is still here. Alt+click to copy', '你写到一半的字还在': 'Your draft is still here', '复制全文': 'Copy all', '待办': 'To-do', '复制好了': 'Copied', '没复制上': 'Couldn’t copy',
  '浏览器没给剪贴板权限': 'The browser didn’t allow clipboard access', '{} 秒': '{}s', '放大看 这张图': 'Enlarge this image', '放大看 {}': 'Enlarge {}',
  '这里会记下你们说过的话，和她做过的每一步': 'Everything you two say and every step she takes shows up here', '（{}）': ' ({})', '【你】': '[You] ', '【你 {}】': '[You {}] ', '这个放不了': 'Can’t play this one', '这张图没打开': 'Couldn’t open this image', '遮挡开着': 'Privacy mask on',
  '按 P 显示以后再点开看': 'Press P to show it, then open it again', '空格': 'Space', '预览': 'Preview', '打开文件夹': 'Open folder', '打开所在位置': 'Reveal in Finder', '复制路径': 'Copy path', '还没看过': 'Not viewed yet',
  '就在项目文件夹里': 'In the project folder', '输出内容': 'Outputs', '数|{} 个': '{}', '先放着': 'Later', '回到台上': 'Back to desk', '看好了': 'Done', '全部收下': 'Take all',
  '她写的文档、递给你的文件；改了哪些代码看聊天记录': 'Docs she wrote and files she gave you. Code changes are in the log', '没摆下的': 'The ones that didn’t fit', '第 {} 个': 'Output {}',
  '另有 {} 个，台上没摆下': '{} more that didn’t fit on the desk', '看全部': 'See all', '换一个': 'Next', '真做的时候会在这里看内容': 'Once connected, it opens right here', '{}，只看不运行': '{}. View only, nothing runs',
  '真做的时候会打开资源管理器': 'Once connected, this reveals it in Finder', '并选中这个文件，不替你运行它': 'With the file selected. It never runs the file for you', '真做的时候会复制完整路径': 'Once connected, this copies the path',
  '草图里的文件是演示用的': 'The files in this demo are made up', '跟 Claude 说': 'Talk to Antigravity', '想插一句什么？': 'Want to chime in?', '想让她做什么？': 'What should she do?', '先不说': 'Not now', '插一句': 'Chime in', '说给她': 'Send',
  '跟她说': 'Talk to her', '知道了': 'Got it', '看完会自己往下放，按空格能停住': 'It moves on by itself. Space pauses it', '她手上的活不会停': 'She keeps working', '她手上的活不会停，这一步做完就会看到': 'She keeps working and sees it after this step',
  'Enter 说出去，Shift+Enter 换行': 'Enter to send, Shift+Enter for a new line', '往下滚，还有': 'Scroll down for more', '往上滚，看过程': 'Scroll up for the steps', '看看': 'View',
  '{}万': w => (w >= 100 ? `${+(w / 100).toFixed(1)}M` : `${Math.round(w * 10)}k`), '任务': 'Task', '当前': 'Current', '在做|当前': 'Now', '结果': 'Result', '列|Token': 'Tokens', '列|智能体': 'Agent', '列|用时': 'Time',
  '没有名字': 'Untitled', '分头找问题，逐个核对，再汇总': 'Find issues, check each one, then sum up', '{} 个智能体': n => c(n, 'agent'), '{} 个 token': '{} tokens', '{} 个智能体正在运行': n => `${c(n, 'agent')} running`, '{} 个智能体失败': n => `${c(n, 'agent')} failed`, '{} 个智能体已完成': n => `${c(n, 'agent')} done`, '{} 个智能体已停止': n => `${c(n, 'agent')} stopped`,
  '{} 个已完成': '{} done', '{} 个已停止': '{} stopped', '正在启动…': 'Starting…', '接下来：{}': 'Up next: {}', '未运行': 'Not run', '还有 {} 个失败': 'and {} more failed', '其他智能体': 'Other agents', '后台任务': 'Background tasks', '运行中 {}': 'Running {}', '已完成 {}': 'Completed {}',
  '更早的 {} 条，去客户端看': n => `${n} older. See ${n === 1 ? 'it' : 'them'} in Claude`, '没有后台任务': 'No background tasks', '还有 {} 条': '{} more', '看全部 {} 个': 'See all {}', '标题|会话': 'Sessions', '点一行就过去': 'Click one to go there',
  '只有这一个会话': 'Just this one session', '看全部 {} 条': 'See all {}', '没有待办': 'No to-dos', '上下文': 'Context', '只算这个会话': 'This session only', '到约 {}% 自动压缩<br>就是那道刻痕': 'Auto-compacts at<br>the ~{}% notch',
  '自动压缩关着': 'Auto-compact is off', '已经用掉<br>这么多': 'Used<br>so far', '还没读到<br>等她回一次话就有': 'No reading yet<br>Shows once she replies', '体力': 'Stamina', '整个账号共用': 'Across your account', '5 小时': '5-hour',
  '每周': 'Weekly', '剩 {}，{} 恢复': '{} left, resets {}', '还没读到，等她回一次话就有': 'No reading yet. Shows once she replies', '她写的文档、递给你的文件列在这里': 'Docs and files she makes show up here', '松开就收': 'Release to close',
  '数字截至 {}　': 'As of {}', '看全部待办': 'See all to-dos', '看看贩卖机': 'View vending machine', '看看输出内容': 'View outputs', '看看纸堆': 'View paper stack', '换到别的会话': 'Switch session', '坐电梯换会话': 'Elevator to other sessions',
  '和她说话': 'Talk to her', '提示|{}{}': (v, n) => (n ? `${v} ${n}` : v), '继续': 'Resume', '外观': 'Layout', '设置': 'Settings', '接上客户端': 'Connect to Antigravity', '回到门口': 'Back to the door', '收起小地图': 'Close the minimap',
  '跟时钟': 'Follow the clock', '语言': 'Language', '画质': 'Graphics', '精细': 'High', '省电': 'Power saver', '省电：影子和边缘粗一点，电脑轻松些': 'Power saver: rougher edges, easier on your computer', '按键': 'Keys', '版本': 'Version', '非官方同人作品，和 Anthropic 没有关系': 'Antigravity port of Claude Office (CC BY-NC-SA 4.0 model by lazy088)',
  '草图控制': 'Demo controls', '走到她跟前能看聊天记录': 'walk up to her to see the log', '走到她跟前就是跟她说话': 'walk up to her to talk',
  'WASD 走动 · 鼠标转头 · Shift 快走 · 右键凑近 · E 或左键互动：{} · 她找你时按 R 直接过去 · C 看输出内容 · T 待办 · L 回看 · G 换会话 · Tab 总览 · P 遮挡 · M 声音 · N 小地图 · Esc 收起界面，没有界面就打开菜单 · 按住 Alt 放出鼠标 · ` 开关这块': 'WASD to walk · Mouse to look · Shift to walk faster · Right-click to lean in · E or left-click to interact: {} · R goes to her when she needs you · C outputs · T to-do · L log · G switch session · Tab overview · P privacy mask · M sound · N minimap · Esc closes what’s open, or opens the menu · Hold Alt to free the mouse · ` toggles this panel',
  '一句说明': 'A short note', '说明.md': 'notes.md', 'docs/说明.md': 'docs/notes.md', '# 说明': '# Notes', '图.png': 'image.png', '先看哪一个？': 'Which one first?', '先看': 'First', '这一个': 'This one', '那一个': 'That one',
  '看一下': 'Take a look', '# 看过了\n改了 `a.js`，**没问题**：\n\n- 一处\n\n```js\nlet a = 1\n```': '# Had a look\nChanged `a.js`, **all good**:\n\n- One spot\n\n```js\nlet a = 1\n```', '会话': 'Session', '周五': 'Fri',
  '通知': 'Notice', '没做成': 'Didn’t work', '好': 'OK', '等等': 'Wait', '# 说明\n正文': '# Notes\nText',

  // 导演：状态、头顶那行、提示（director.js）
  '她又交了 {} 个': n => c(n, 'more output'), '看完手上这几个，就摆上来': 'She’ll set them out once you’re done with these', '还没有可以回看的': 'Nothing in the log yet',
  '她开始工作以后，每一步都会记在这里': 'Once she starts working, every step is kept here', '连接断开，这边会一直试着重连；Claude 还在不在运行，去客户端看': 'Disconnected, trying to reconnect. Check the Claude app to see if Claude is still running',
  '选好的替你留着': 'Your picks are saved', '连接断开，连上再答': 'Disconnected. You can answer once it’s back', '连上以后再答': 'You can answer once it’s back', '连上以后再跟她说': 'You can talk to her once it’s back',
  '体力回来了': 'Stamina is back', '要接着干，去客户端里说一声': 'To keep going, say so in Claude', '要接着干，过去跟她说一声': 'To keep going, go tell her', '听到了': 'She heard you', '她手上这步做完就会看': 'She’ll read it after this step',
  '她看到你插的话了': 'She’s read what you added', '这句没送到': 'That didn’t get through', '客户端没收，字还留着。先去客户端里说一句，这边多半就能说了': 'Claude didn’t take it. Your words are saved. Say something in Claude first, and it should work here again', '插话': 'chimed in', '插话，已看到': 'chimed in, seen',
  '插话，没送到': 'chimed in, not delivered', '没送到': 'not delivered', '没回音': 'not confirmed', '斜杠开头的，要你在客户端里发': 'Slash commands have to come from you, in Claude',
  '没放进它的输入框，去那边自己打一遍': 'It couldn’t be put in the input box, so type it there yourself', '这句要你在客户端里发': 'This one has to come from you, in Claude', '字放进它的输入框了，过去按一下回车就行': 'Your words are in its input box. Go there and press Enter', '她现在没事找你': 'She doesn’t need you right now', '走到她跟前按 E，能看聊天记录': 'Walk up to her and press E to see the log', '走到她跟前按 E，就能跟她说话': 'Walk up to her and press E to talk',
  '现在没有待办': 'No to-dos right now', '还没有总结': 'No summary yet', '这一轮说完才有': 'It appears when she finishes this turn', '她在等你去客户端批准': 'She needs your approval in Claude', '计划在客户端里，等你看': 'Her plan is ready in Claude',
  '体力用完，她睡着了': 'Out of stamina, she’s asleep', '还没有输出内容': 'No outputs yet', '最近没有输出内容': 'No recent outputs', '更早写的没记着，去客户端里往上翻': 'Scroll up in Claude to find older ones', '最近 {} 个': '{} recent', '最近输出内容 {} 个': n => c(n, 'recent output'), '她写的文档、递给你的文件，会摆在台子上': 'Documents she writes and files she sends you go on her desk', '这几个看过了': 'You’ve seen these',
  '都看过了': 'You’ve seen them all', '文件还在原来的地方，没有搬动': 'The files are still where they were', '连接断开，字替你留着': 'Disconnected. Your words are saved', '体力用完，字替你留着': 'Out of stamina. Your words are saved',
  '她在等你回答，先收起再答': 'She needs your input. Close this to answer', '计划在客户端里等你看': 'Her plan is ready for review in Claude', '刚才停在半路': 'She stopped partway', '接着做': 'Keep going',
  '字替你留着，恢复以后再说': 'Your words are saved for when it’s back', 'board|小助手': 'Helpers', 'board|后台命令': 'Background commands', '工位已满，另有 {} 个': 'Desks full, {} more waiting',
  '另有 {} 个后台命令运行中': n => `${c(n, 'background command')} running`, '另有 {} 个已停止': '{} stopped', '已收到': 'Got it', '分派任务中': 'Delegating a task', '接收结果中': 'Getting the result', '已完成，{}': 'Done. {}', 'sub|已完成': 'Done',
  '{} 道题': n => c(n, 'question'), '体力用完：{} 恢复': 'Out of stamina. Resets {}', '出错停止：{}': 'Hit an error: {}', '去客户端里接着说': 'Continue in Claude', '过来跟她说一声': 'Come and talk to her',
  '{}，去客户端里接着说': '{}. Continue in Claude', '{}，去客户端看一眼': '{}. Check in Claude', '{}，过来跟她说一声': '{}. Come and talk to her', '搜索文件中': 'Searching files', '已搜索文件': 'Searched files', '搜索网页中': 'Searching web', '已搜索网页': 'Searched web',
  '读取网页中': 'Reading page', '已读取网页': 'Read page', '查看图片中': 'Viewing image', '已查看图片': 'Viewed image', '使用工具中': 'Using a tool', '读取文件中': 'Reading file', '读取文件中 · {}': 'Reading files · {}',
  '已读取 {} 个文件': n => `Read ${c(n, 'file')}`, '编辑中 {}': 'Editing {}', '已编辑 {}': 'Edited {}', '编辑失败': 'Edit failed', '编辑失败 {}': 'Edit failed: {}', '编写命令中': 'Writing a command', '运行命令中 {}': 'Running a command {}',
  '查看结果': 'Checking the result', '已转到后台': 'Moved to background', '压缩上下文中': 'Compacting', '压缩完成': 'Compacted', '上下文约占 {}%': 'Context ~{}%', '工具': 'Tool', '等待中 {}': 'Waiting {}',
  '等待子 Agent {}': 'Waiting for subagents {}', '等待模型响应 {}': 'Waiting for the model {}', '　→　': ' → ', '看看新的输出内容': 'View new outputs', '看看她': 'Check on her', '看她问了什么': 'See what she asked',
  '看她在等什么': 'See what she needs', '看聊天记录': 'See the log', '回答她': 'Answer her', '跟她说一声': 'Talk to her', '跟她说话': 'Talk to her', '看总结': 'See the summary', '看总结和输出内容': 'See summary and outputs',
  '再看总结，跟她说话': 'Reread the summary or talk', '插一句话': 'Chime in',

  // 接上客户端（live.js）
  'old|看怎么装': 'How to update',
  '- **它能看到**：你和 Antigravity 说的话，她用的工具和拿到的结果（读到的文件、命令的输出），待办和用量，还有本地 Antigravity 会话的标题和项目文件夹。认得出来的密钥、密码会先遮掉，但不保证遮全；图片、视频、音频和你点开预览的文件不遮。\n- **送到哪**：只送到这台电脑上的这个窗口，它自己不往网上发，内容也不存盘。\n- **能替你做什么**：你在这个窗口里答的题、说的话，通过本地桥接和 Hook 转给 Antigravity；批准操作仍在 Antigravity 里点。\n': '- **What it sees**: what you and Antigravity say, the tools used and what they return (files read, command output), to-dos and token usage, plus local Antigravity session titles and workspace folders. Recognized keys and passwords are masked first. Images, video, audio and files you preview aren’t masked.\n- **Where it goes**: only to this local window on your Mac. Anti-Office doesn’t send anything online or save conversations to disk.\n- **What it can do on your behalf**: answers and follow-ups sent from this window are queued via the local Antigravity plugin hooks (or start a new Antigravity conversation). Approvals are still handled in Antigravity.\n',
  '1. 在 Antigravity 中新开一个会话，或者在已打开的会话里发一条消息，她就动起来了。\n2. 如果刚装上插件，在 Antigravity 里的 Customizations 页面确认 **anti-office** 已启用，或新开一个对话。\n\n还是没动静，对一遍：\n\n- 会话要在本机运行（`~/.gemini/antigravity/brain/` 下有记录）。\n- 确认 `~/.gemini/config/plugins/anti-office/hooks/hooks.json` 已就绪，也可以在下方点击“装上”自动安装。\n- 本机如果设了代理环境变量，请把 `127.0.0.1` 加进 `NO_PROXY`。': '1. Start a new conversation in Antigravity or send a message in an active one — she’ll start moving.\n2. If you just installed the plugin, make sure **anti-office** is enabled in Antigravity’s Customizations page, or start a new conversation.\n\nStill nothing? Check these:\n\n- Sessions must run locally (stored under `~/.gemini/antigravity/brain/`).\n- Make sure `~/.gemini/config/plugins/anti-office/hooks/hooks.json` is installed (click Install below if needed).\n- If your machine uses a proxy, add `127.0.0.1` to `NO_PROXY`.',
  '- **不想要了**：删掉这个文件夹就行，{}': '- **To remove it**: delete the folder {}',
  '## 没放进去\n多半是那个文件夹正被别的程序占着，等一下再点一次。\n\n自己动手也一样：把项目里的 `anti-office-plugin` 文件夹，放到 {}。': '## Couldn’t install the plugin\nAnother program may be using that folder. Wait a moment and try again.\n\nYou can also copy `anti-office-plugin` from the repo into `{}` manually.',
  '再试一次': 'Try again', '先不装': 'Not now', '装上': 'Install', '换上': 'Update', '先不换': 'Not now',
  '## 换好了\n新开的会话会自动使用新版插件。\n\n{}{}': '## Updated\nNew Antigravity conversations will use the updated plugin automatically.\n\n{}{}',
  '## 接上了\n新开的会话会自己连上来。按 `Tab` 看都有哪些，点一下就换过去。\n\n{}{}': '## Connected\nNew sessions connect on their own. Press `Tab` to see them all, and click one to switch to it.\n\n{}{}',
  '## {}\n正看着的这个会话，新开一个对话即可使用最新版本。\n\n{}{}': '## {}\nStart a new conversation to use the latest interactive features.\n\n{}{}',
  '换好了': 'Updated', '这个会话还在用旧的': 'This session still uses the old version', '现在能说话、答题了': 'You can talk and answer here now', '走到她跟前按 E': 'Walk up to her and press E',
  '## 还差一步：把小模组装进 Antigravity\n小模组是 Antigravity 里的一个插件（hooks + skill）。装上以后，你的会话会把正在发生的事实时送到这边来，她就跟着动了。\n\n{}{}{}': '## One step left: install the Antigravity plugin\nThe plugin installs lifecycle hooks (`~/.gemini/config/plugins/anti-office`) so Antigravity streams live events to this window.\n\n{}{}{}',
  '\n\n还没检测到 `~/.gemini` 目录。先运行一次 Antigravity，再来装这个。': '\n\nNo `~/.gemini` directory found yet. Run Antigravity once first, then come back to install.',
  '## 小模组有新的一版\n现在装着的是旧的。换上以后，新开的会话用新的。\n\n{}{}': '## Plugin update available\nAn older version of the plugin is installed. Update so new conversations use the latest version.\n\n{}{}',
  '## 装不了：那里已经有一个同名的文件夹\n{} 里面不是 {} 的小模组，没敢动它。看看是什么，挪开以后再来装。': '## Can’t install: that folder name is taken\nWhat’s in {} isn’t the {} plugin, so it was left alone. See what it is, move it somewhere else, then try again.',
  '## 文件不全\n旁边少了 `anti-office-plugin` 文件夹。请检查项目目录是否完整。': '## Missing plugin files\nThe `anti-office-plugin` folder is missing next to the server.',
  '装好了，去 Antigravity 里开一个新会话': 'Installed. Start a new conversation in Antigravity', '还没有会话连上来': 'No sessions connected yet', '小模组有新的一版': 'Plugin update available', '小模组还没装，她还动不了': 'She can’t move until the plugin is installed',
  '看怎么装': 'How to install', '还没有会话连上来。在 Antigravity 里新开一个对话，说句话就有了': 'No sessions connected yet. Start a conversation in Antigravity and say something', '看别的原因': 'Still nothing?',
  '和小程序断开了。一直连不回来，就关掉这个窗口，再打开一次': 'Connection lost. If it doesn’t come back, close this window and open it again', '这个会话在客户端里关掉了': 'This session was closed in Claude',
  '窗口刚才崩了，又替你打开了': 'The window crashed, so it was reopened', '没说完的字还在，走到她跟前接着写': 'Your unsent text is still here. Walk up to her to finish it',
  '正在找客户端里开着的会话…': 'Looking for open sessions in Claude…', '"{}"在等你': '“{}” is waiting for you', '过去看看，这边不会停': 'Go see. Work here keeps going', '接上了': 'Connected', '正在接过来…': 'Switching over…',
  '正在客户端里打开': 'Opening it in Claude', '一连上，这边就过去': 'This window follows once it’s connected', '它还没连上': 'It still isn’t connected', '"{}"连上了': '“{}” is connected', '你收起这个窗口，就过去看它': 'Close this and you’ll go to it', '去客户端里跟它说句话。还不行，就在那边输入 /reload-plugins': 'Say something to it in the Claude app. If that doesn’t help, type /reload-plugins there', '没能叫客户端打开它': 'Couldn’t open it in Claude', '去客户端里点它': 'Open it in the Claude app instead',
  '现在没有别的会话在等你': 'No other session needs you', '点这里换上，也可以按 Esc': 'Click here to update, or press Esc', '小模组没放进去': 'Couldn’t install the mod', '点这里再试一次': 'Click here to try again', '实时': 'Live', '实时 · 只能看': 'Live · view only', '这个会话只能看': 'This session is view only', '它用的还是旧的小模组。过半分钟左右会自己换成新的；一直没换，就新开一个会话': 'It’s still using the old mod. It should switch by itself in about half a minute. If it doesn’t, start a new session', '它用的还是旧的小模组。新开一个会话，就能在这儿说话、答题': 'It’s still using the old mod. Start a new session to talk and answer here',
  '小模组是旧的，这个会话只能看': 'This session uses the old mod, so it’s view only', '正在送过去…': 'Sending…', '答案没送到': 'Your answer didn’t get through', '客户端那边没接，等一下再试一次': 'Claude didn’t pick it up. Wait a moment and try again',
  '不确定送到没有': 'Not sure that got through', '没等到回音，去客户端看一眼': 'No reply came back. Check in Claude', '话交过去了，客户端还没动静': 'Sent, but Claude hasn’t reacted yet', '去客户端看一眼': 'Check in Claude', '那边没看懂，再答一次': 'That wasn’t understood. Try answering again', '这道题要去客户端里答': 'Answer this one in Claude',
  '这个文件这边看不了': 'Can’t preview this file here', '点"打开所在位置"去看': 'Use “Reveal in Finder” instead', '太长，只显示开头': 'Too long, showing the start', '复制这段': 'Copy this part', '小程序是旧的，还不会读文件': 'This window’s program is an older version', '关掉这个窗口，再双击打开一次': 'Close this window, then open it again',
  '没找到这个文件': 'Couldn’t find this file', '可能已经挪走或者改名了': 'It may have been moved or renamed', '没能打开这个网址': 'Couldn’t open this link', '可以在客户端里点它': 'You can click it in Claude',

  // 开门（main.js）
  '正在布灯…': 'Hanging the lights…', '正在搭东京…': 'Building Tokyo…', '正在装玻璃铺地毯…': 'Fitting glass and carpet…', '正在摆会议室和茶水间…': 'Furnishing the meeting room and kitchen…', '正在抬总管的大桌子…': 'Carrying in her big desk…',
  '正在收拾十五个工位…': 'Tidying fifteen desks…', '正在接电梯和贩卖机…': 'Hooking up the elevator and vending machine…', '正在请她过来…': 'Asking her over…', '小助手正在换衣服…': 'Helpers are getting dressed…', '正在取字体…': 'Getting fonts…',
  '马上就好…': 'Almost ready…', '正在开灯…': 'Turning on the lights…', '正在收拾界面…': 'Tidying up…', '正在换到 {}…': 'Switching to {}…', '正在请她过来…': 'Asking her over…',
  '正在请她过来… {}%': 'Asking her over… {}%', '布局数据没读到': 'Couldn’t load the layout',
  '这个浏览器画不了三维画面。换新版 Edge 或 Chrome，或者在浏览器设置里打开"图形加速"再试': 'This browser can’t draw 3D. Use an up-to-date Edge or Chrome, or turn on “graphics acceleration” in the browser settings and try again',
  '{}：数据有问题': '{}: something’s wrong with the data', '没有"{}"这一版，先看{}': 'No layout “{}”, showing {}', '画面出错了，刷新一下': 'Something broke on screen. Refresh the page',
  '电脑有点吃力，已换省电画质': 'Switched to power saver graphics', '想换回来：按 Esc，设置': 'Your computer was struggling. To switch back, press Esc, then Settings', '她的模型没读到': 'Couldn’t load her model',
  '先用替身站着，动作照样能看。按 F5 再试；还不行，先关掉这个窗口，把压缩包重新解压一遍': 'A stand-in takes her place and still acts everything out. Press F5 to try again. If that doesn’t help, close this window and unzip the download once more',
  '先用替身站着，动作照样能看。多半是网没连上，看看网络，再按 F5': 'A stand-in takes her place and still acts everything out. You’re probably offline: check your connection, then press F5',

  // 走动和互动（player.js）
  '退回来': 'Step back', 'desk|看看': 'See', 'desk|「{}」': '“{}”', 'desk|「小助手」': 'this helper', '{}在忙什么': 'what {} is doing', '{}在等什么': 'what {} is waiting for', '{}做得怎么样': 'how {} did',
  '「{}」的桌子': name => `the ${name.toLowerCase()}’s desk`, '「工位」的桌子': 'this desk', 'window|看看': 'Look', '窗外': 'out the window',

  // 看重演（replay.js）
  '从头': 'Start', '派小助手': 'Sends out helpers', '叫停一个': 'Stops a helper', '她来提问': 'Asks you', '写一篇长的': 'Writes a long file', '收尾': 'Wraps up', '你按了停止': 'You pressed stop', '你点了拒绝': 'You said no',
  '录下来的会话': 'Recorded session', '{} 月 {} 日 {}:{}:{}': (m, d, h, min, s) => `${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][m - 1]} ${d}, ${h}:${min}:${s}`,
  '没找到录制': 'No recording found', '录下来的数据只放在录它的那台电脑上，不在这个文件里': 'Recordings stay on the computer they were made on. They aren’t part of this file',

  // 重演的进度条
  '空格：停住，再按一下接着放': 'Space: pause, press again to play', '重演放到哪了': 'Replay position', '拖着找，左右键前后跳 {} 秒': 'Drag to seek, or use the left and right arrow keys to jump {} seconds', '快慢': 'Speed', '{} 倍': '{}×',
  '从头再放': 'Play again', '接着放': 'Play', '暂停': 'Pause', '录到这里为止': 'End of recording', '录于 {}': 'Recorded {}', '{}，{}': '{}, {}',

  // 客户端来的消息（translate.js）
  '提交': 'Commit', '开 PR': 'Create PR', '合并': 'Merge', '修 CI': 'Fix CI', '处理评论': 'Address comments', '解决冲突': 'Resolve conflicts', '验证': 'Verify', '归档': 'Archive', '新会话': 'New session',
  '步数用完': 'Reached the turn limit', 'why|出错': 'Something went wrong', '模型那边出错': 'The model had an error', '模型那边太忙': 'The model is overloaded', '请求太频繁': 'Too many requests', '登录失效了': 'You’re signed out', '账号有问题': 'There’s a problem with your account', '没有这个模型': 'That model isn’t available', '请求没被接受': 'The request was rejected', '一次说得太长': 'The reply got too long', '她没法回答这个': 'She can’t answer this one', '周日': 'Sun', '周一': 'Mon', '周二': 'Tue', '周三': 'Wed', '周四': 'Thu',
  '周六': 'Sat', '加载工具': 'Loading tools', '分派任务': 'Delegate a task', '启动工作流': 'Run workflow', '编排工作流中': 'Planning a workflow', '停止任务': 'Stop task', '停止任务中': 'Stopping task', '转告小助手': 'Message a helper',
  '转告小助手中': 'Messaging a helper', '使用技能': 'Use a skill', '使用技能中': 'Using a skill', '递文件': 'Send file', '递文件中': 'Sending file', '写结果': 'Writing the result', 'name|工作流': 'Workflow', 'step|智能体': 'Agents',
  'name|小助手': 'Helper', '：': ': ', '{} 字': n => c(n, 'character'),

  // 草图控制（demo.js）
  '，': ', ', '{}：{}': '{}: {}', '演示数据 · 没有连接 Antigravity': 'Demo data · not connected to Antigravity', '重演 · 放的是录下来的真事': 'Replay · recorded from real work',
  '已暂停 · 点一下画面或走一步就继续': 'Paused · click or take a step to resume', '周报': 'weekly-reports', '周五 9:00': 'Fri 9:00', '要不要先发到预发环境试一遍？': 'Want me to try it on staging first?', '发到预发环境': 'Deploy to staging',
  '等我看完再说': 'Let me read first', '演示：当作已经到 {} 了': 'Demo: let’s say it’s {}', '把便签重做一版': 'Rebuild the sticky notes app', '记下了：{}。': 'Noted: {}.', '想想这周怎么安排': 'Think through my plan for this week',
  '服务器暂时太忙': 'The server is overloaded right now', '给结账页加上开发票': 'Add invoices to the checkout page', '把所有小工具过一遍': 'Go through all the little tools', '批量改标题': 'Update all the page titles',
  'error 第 4 行：<title> 没有结束标签': 'error line 4: <title> is never closed', 'check|通过': 'Passed', '分十五路审查这次改动': 'Review this change in fifteen parts', '分二十路审查这次改动': 'Review this change in twenty parts',
  '十五路审查跑完十四路。"{}"没跑成，沙箱一直连不上，要不要换个时间再试？': 'Fourteen of the fifteen review parts finished. “{}” never ran because the sandbox is unreachable. Should I try again later?',
  '二十路审查跑完十九路。"{}"没跑成，沙箱一直连不上，要不要换个时间再试？': 'Nineteen of the twenty review parts finished. “{}” never ran because the sandbox is unreachable. Should I try again later?', '全面检查一遍': 'Give everything a full check',
  '东西比较多，我开一个工作流：分头找问题，逐个核对，再汇总。': 'That’s a lot to cover, so I’ll start a workflow: find issues, verify each one, then sum up.', '全面检查': 'Full check',
  '检查完了：61 项里 60 项没问题，有 1 项没跑起来，我把它记在最后了。': 'All done: 60 of the 61 checks are fine. One never ran, and I noted it at the end.',
  '## 检查结果\n\n- 没问题：60 项\n- 没跑起来：1 项（`notes.html` 的打印样式，浏览器没有响应）\n': '## Results\n\n- No issues: 60\n- Never ran: 1 (print styles in `notes.html`, the browser stopped responding)\n',
  '把草图改一轮': 'Do a round of changes on the demo', '这一轮十二件都改完了。': 'All twelve changes in this round are done.', '把视频转成 GIF': 'Turn the video into a GIF', 'ffmpeg 转 GIF': 'Convert to GIF with ffmpeg',
  '转换要一会儿，先放到后台跑，我接着写说明。': 'The conversion takes a while, so it can run in the background while I write the notes.', '照这张图改结账流程': 'Change the checkout flow to match this image',
  '防重复扣款是怎么做到的？': 'How do we avoid charging someone twice?',
  '给每次付款贴一个编号。网断了要重试，就带着同一个编号去，对方一看这笔办过了，就不会再扣一次钱。编号要跟着订单走，不能每次重试都换新的。': 'Every payment gets its own key. If the network drops and we retry, the retry carries the same key, so the other side sees it was already handled and doesn’t charge again. The key belongs to the order: a retry never gets a new one.',
  '迁移那边已经问过了': 'That question was already asked', '想再看一次，点"跳到提问"': 'To see it again, choose “Jump to question”', '"{}"在等你回答': '“{}” needs your input',
  '收到了："{}"。不过这里还是草图，没有连着 Claude，我没法真的去做。': 'Got it: “{}”. This is only a demo though, not connected to Claude, so I can’t really do it.',
  '等接上以后，你走过来说的话会原样进到这个会话里，我照着做，你在这儿看着就行。': 'Once it’s connected, what you say here goes into this session word for word. I’ll do the work and you can watch.',
  '看到你说的"{}"了。草图里我先接着演原来的。': 'I saw your “{}”. In this demo I’ll keep going with what I was doing.', '这是重演，这句话没有送出去': 'This is a replay, nothing was sent',
  '接上客户端以后，你在这儿说的话才会真的送到': 'Once connected, what you say here reaches her', '收起预览（Esc）': 'Close preview (Esc)', '输出内容 {} 个还没看': n => c(n, 'output') + ' not viewed yet',
  '这一轮做完了，总结还没看': 'Work is done, summary not read yet', '去看看': 'Go see', '她有问题要问你': 'She has a question for you', '计划写好了': 'The plan is written', '有一步要你去客户端批准': 'One step needs your approval in Claude',
  '正在做"{}"': 'Working on “{}”', '停在你叫停的地方': 'Stopped where you told her to', '去客户端看原因': 'See why in Claude', '没有变化，就不出"你回来了"那张卡': 'Nothing changed, so no “Welcome back” card',
  '她忙着、在等你、做完了你还没看的时候再点': 'Try it while she’s busy, waiting for you, or done with something you haven’t seen', '你离开了 12 分钟': 'You were away for 12 minutes', '重演（录下来的真事）': 'Replay (real recordings)',
  '一次任务': 'One task', '从头演一遍': 'Play from the start', '跳到提问': 'Jump to question', '跳到写代码': 'Jump to coding', '跳到二十路审查': 'Jump to review', '跳到做完': 'Jump to the end', '突发状况': 'Surprises',
  '一次问三题': 'Three questions', '被停止': 'Stopped by you', '压缩上下文': 'Compact context', '忙起来': 'Busy', '想久一点': 'Long think', '很长的待办': 'Long to-do list', '连读 12 个文件': 'Read 12 files', '一口气 16 件事': '16 quick steps',
  '15 个小助手': '15 helpers', '20 个小助手': '20 helpers', '工作流': 'Workflow', '长命令转后台': 'Long background command', '看一张图': 'Look at an image', '只是聊天': 'Just chatting', '没事做': 'Nothing to do', '多个会话': 'Sessions',
  '那边在等你': 'Question elsewhere', '时段': 'Time of day', '白天': 'Day', '黄昏': 'Dusk', '夜晚': 'Night', '镜头': 'Camera', '首页': 'Home', '走动': 'Walk', '侧面看她': 'Side view', '看工位': 'Desks', '看窗边': 'Window',
  '转头快慢': 'Look speed', '慢': 'Slow', '中': 'Medium', '快': 'Fast', '走路起伏': 'Head bob', '鼠标样子': 'Pointer', '小手': 'Little hand', '系统的': 'System', '走路时镜头跟着脚步起伏，容易晕就调轻或关掉': 'Turn it down or off if you get motion sick', '关': 'Off', '轻': 'Light', '正常': 'Normal', '其他': 'Other', '隐私遮挡': 'Privacy mask', '离开又回来': 'Leave and return', '关掉声音': 'Turn sound off', '打开声音': 'Turn sound on', '声音开了': 'Sound on',
  '声音关了': 'Sound off', '后台命令 {} 个': n => c(n, 'background command'), '没有后台命令在运行': 'No background commands running', '到约 80% 会自动压缩': 'Auto-compacts at about 80%', '拖着看，按 Esc 打开菜单': 'Drag to look, Esc for menu',
  '按住左键拖着看，WASD 走动': 'Drag to look, WASD to walk', 'E 互动 · Tab 总览 · Esc 打开菜单': 'E Interact · Tab Overview · Esc Menu', '按 Esc 打开菜单，可以换布景': 'Press Esc for the menu and layouts',
  'N 小地图 · M 声音': 'N Minimap · M Sound', '鼠标转头，WASD 走动': 'Mouse to look, WASD to walk', 'E 互动 · Tab 总览 · L 回看 · Esc 打开菜单': 'E Interact · Tab Overview · L Log · Esc Menu',
  '这里收不住鼠标': 'Can’t capture the mouse here', '还是按住左键拖着看': 'Hold the left button and drag to look',

  // 大屏、桌上的屏、待办板（screens.js）
  '✓ 另有 {} 项通过': '✓ {} more passed', '{} 分 {} 秒': '{}m {}s', '角标|修改': 'Edit', '角标|新建': 'New', '{} 行': n => c(n, 'line'), '{} / {} 行': (i, n) => `${i} / ${c(n, 'line')}`, '后台命令失败': 'Background command failed',
  '后台命令已完成': 'Background command done', '在贩卖机那边接着运行，完成后会掉一罐出来': 'You’ll get a can when it’s done', '计时|运行中 {}': 'Running {}', '最多等 {} 分钟': 'Up to {} min', '没有输出': 'No output', '运行失败': 'Failed',
  '运行完成': 'Completed', '运行失败 {}': 'Failed after {}', '运行完成 {}': 'Completed in {}', '耗时 {}': 'Took {}', '命令行': 'Terminal', '搜索失败': 'Search failed', '打开失败': 'Couldn’t open', '读取完成': 'Done reading',
  '搜网页|找到 {} 条': n => `Found ${c(n, 'result')}`, '没有结果': 'No results', '搜索完成': 'Search done', '搜网页|网页': 'The web', '一个网页': 'A web page', '小助手工作中': 'Helpers at work', '小助手已完成': 'Helpers are done',
  '已完成 {} / {}': '{} / {} done', '几个|失败 {}': '{} failed', '几个|已停止 {}': '{} stopped', '几个|运行中 {}': '{} running', '几个|已完成 {}': '{} done', '还有 {} 个': '{} more', '去看|待办': 'to-dos', '前面 {} 条都完成了': '{} earlier, all done', '前面 {} 条，完成 {} 条': '{} earlier, {} done', '后面还有 {} 条': '{} more to go', '后面还有 {} 条，完成 {} 条': '{} more below, {} done', '你插话之前定的': 'Earlier plan', '停在这条': 'Paused here',
  '未命名': 'Untitled file', '后台已完成': 'Background done', '后台失败': 'Background failed', '项目总览': 'Overview', '还没有': 'None yet', '总览|小助手': 'Helpers', '总览|进行中 {}': '{} busy',
  '总览|后台任务': 'Background', '没有': 'None', '还不知道': 'Unknown', '约 {}%': '~{}%',

  // 会话牌、贩卖机、纸堆、记数牌（gear.js）
  '去看|贩卖机': 'vending machine', '去看|纸堆': 'paper stack', '去看|会话牌': 'session board', '去看|电梯': 'elevator', '去看|换会话': 'Switch sessions by', '去看|输出内容': 'outputs', '牌子|纸堆': 'Paper stack', '封面|文件': 'File',
  '纸箱|另有': 'And', '纸箱|{} 个': '{} more', '牌子|贩卖机': 'Vending machine', '几个|完成 {}': '{} done', '已运行 {}': 'Running for {}', '牌子|会话': 'Sessions', '另有 {} 个': '{} more', '你在这里': 'You’re here', '牌子|进行中': 'Running',
  '牌子|已完成': 'Done', '共 {}': '{} total', '已派 {}': '{} sent out', '小助手空闲': 'Helpers are idle', '工作流　{}': 'Workflow: {}',

  // 小助手（clawd.js）
  '小助手': 'Helper',

  // 她手里的纸（hero.js）
  '纸上|权限': 'Permission', '纸上|计划': 'Plan', '纸上|说话': 'Talk',

  // 新人桌上的卡片
  '欢迎': 'Welcome',

  // 屋里的标牌（zones.js）
  '角色设计　ZipZipPipe': 'Character design　ZipZipPipe', '参考图像　ApprenTice': 'Reference art　ApprenTice', '三维模型　lazy088': '3D model　lazy088', '用到的工具　Claude Code, GPT, Tripo': 'Made with　Claude Code, GPT, Tripo',
  '非官方同人': 'Unofficial fan work', 'bin|瓶罐': 'Bottles', 'bin|纸类': 'Paper', 'bin|其他': 'Other', '灭火器': 'Fire extinguisher', '会议室': 'Meeting room', 'sign|会议区': 'Meeting area', 'sign|洽谈角': 'Chat corner',
  'sign|茶水间': 'Kitchen', 'sign|打印区': 'Printer', 'sign|储物区': 'Storage', 'sign|休息区': 'Lounge', 'sign|等候区': 'Waiting area', 'sign|前台': 'Reception', 'sign|资料角': 'Library', 'sign|电话间': 'Phone booth',
  'sign|衣帽间': 'Cloakroom', 'sign|出入口': 'Entrance', 'sign|电梯': 'Elevator',

  // 墙上的牌子（room.js）
  '员工通道': 'Staff only', '疏散示意图': 'Evacuation plan', '消火栓': 'Fire hose', '安全出口': 'EXIT', '● 您在这里': '● You are here',

  // 平面图（plan.js）
  'plan|大屏': 'Big screen', 'plan|待办板': 'To-do board', 'plan|贩卖机': 'Vending machine', 'plan|电梯': 'Elevator', 'plan|会话牌': 'Session board', 'plan|记数牌': 'Tally board', 'plan|大门': 'Front door',
  'plan|小助手的门': 'Helpers’ door', 'plan|休息角': 'Lounge', 'plan|储物柜': 'Lockers', 'plan|书架': 'Bookshelf', 'plan|吧台': 'Bar', 'plan|花箱': 'Planter', 'plan|长凳': 'Bench', 'plan|衣架': 'Coat rack', 'plan|边柜': 'Sideboard',
  'plan|饮水机': 'Water cooler', 'plan|总管': 'Her desk', 'pin|她': 'Claude', 'plan|工位 {} 排 ×{}': 'Desks {} × {}', 'plan|工位 {}': 'Desks {}', 'plan|工位': 'Desks', 'plan|第一眼': 'First view', 'plan|落地窗': 'Window',
  '东京塔': 'Tokyo Tower',

  // 十五个工位各是谁的
  '植物党': 'Plant lover', '手办党': 'Figure collector', '续命咖啡': 'Coffee addict', '数位板设计': 'Tablet artist', '耳机音乐': 'Music lover', '零食': 'Snacker', '玩具积木': 'Brick builder', '相机镜头': 'Photo nerd', '养生茶': 'Tea drinker',
  '文具手帐': 'Journal keeper', '测试机堆': 'Phone tester', '健身': 'Gym regular', '午睡党': 'Napper', '新人': 'Newcomer', '极简': 'Minimalist',

  // 四种布景
  '甲 · 转角窗': 'A · Corner windows', '一条笔直的主过道把人带到窗前：左手总管，右手一整片工位，最像真的写字楼': 'One straight aisle to the windows. Claude on the left, desks on the right',
  '进门一条直路走到窗前，最好认路': 'One straight path from the door to the windows, so it’s the easiest to find your way around',
  '两面落地窗在墙角相接，工位两面采光': 'Two glass walls meet in the corner, so the desks get light from two sides', '大屏最大最清楚，就挂在她背后的木格栅上': 'The big screen is largest and clearest here, on the wood slats behind her',
  '她在画面偏左，背后是墙，跟城市不在一起': 'She’s off to the left with a wall behind her, away from the city view', '第一眼看不到贩卖机，要回头': 'You have to turn around to see the vending machine',

  // 乙
  '乙 · 扇形阶梯': 'B · Tiered arc', '三排工位 4+5+6 摆成弧形，一排比一排高，像小看台；正前方是一整面长窗': 'Three curved rows, each a step higher, facing one long window',
  '十五只小助手都朝着你，一眼看清谁在忙': 'All fifteen helpers face you, so you can tell at a glance who’s busy', '东京塔和整片城市就在正前方': 'Tokyo Tower and the whole city are straight ahead',
  '她坐在看台前面，抬头就看得到整个团队': 'She sits in front of the rows and only has to look up to see the whole team', '地上有台阶，真要装修最费事': 'The floor has steps, so it would be the hardest to build for real',
  '大屏看着比甲小三分之一，字装得少': 'The big screen looks a third smaller than in A and holds less text', '护栏': 'Railing',

  // 丙
  '丙 · 长窗对向岛': 'C · Window island', '站在长桌这头往里看。三排：一排靠窗，两排面对面拼成岛，总管在岛的右前方': 'Long desks by the window, two rows face to face. Claude ahead on the right',
  '十五只全在画面里，桌上的杂物离你最近': 'All fifteen helpers are in view, and the things on their desks are right in front of you', '一整条长窗，从门口一直通到最里面': 'One long window runs from the door all the way to the back',
  '大屏、待办板、贩卖机，第一眼都看得到': 'You can see the big screen, to-do board and vending machine right away', '她离你最远，脸比另外三版小三分之一': 'She’s the farthest away, so her face looks a third smaller than in the other three',
  '靠窗那排背对着你，看不到脸': 'The window row has its back to you, so you can’t see faces', '矮边柜': 'Low sideboard',

  // 丁
  '丁 · 观景角': 'D · Scenic corner', '墙角斜切成一整面观景窗，总管坐在城市前面，全场最气派的位置给了她': 'The corner is one big picture window. Claude gets the grandest seat, with the city behind her',
  '她身后就是城市和塔，第一眼最好看': 'The city and the tower are right behind her, the best first view', '进门顺着木地板一路走到她桌前': 'Follow the wood floor from the door right up to her desk',
  '三排横着排开，十五只都朝着门口': 'Three rows across the room, all fifteen helpers facing the door', '第一眼看不到贩卖机，要转身': 'You have to turn around to see the vending machine', '站会桌': 'Standing table',

  // 家具
  'sign|会议桌': 'Meeting table', 'sign|小圆桌': 'Round table',
  '查看手机通知': 'Open virtual smartphone',
  '在手机上回复，或按 G 乘电梯过去': 'Reply on phone or press G for elevator',
  '形象': 'Avatar', '自动（按服务商）': 'Auto (Provider)',
  '手动选择': 'Manual choice', '按服务商自动切换': 'Auto by provider',
  '当前形象：{} · {}': 'Active avatar: {} · {}',
  '仅 {} 楼': '{}F only',
  '所有楼层': 'All floors',
  '默认 / 自动': 'Default / Auto',
  '仅此楼层': 'Set for this floor',
  '全局指定': 'Set globally',
  '当前 {} 楼名称：{} · {}': 'Name on {}F: {} · {}',
  '当前 {} 楼形象：{} · {}': 'Avatar on {}F: {} · {}',
  '楼层名称': 'Office name',
  '默认': 'Default',
  '显示在 {} 楼电梯旁墙面与界面中：{}': 'Elevator wall plaque & UI ({}F): {}',
  '{} 楼办公室': 'Floor {} Office',
  '形象切换失败': 'Failed to switch avatar',
  '仓库公告板': 'Repo Bulletin Board',
  '{} 条未解决 · 按 E 打开': '{} open · Press E to open',
  '暂无共享通知': 'No open repo notes yet',
  '使用贩卖机': 'Use vending machine',
  '打开茶水间': 'Open kitchen',
  '使用打印机': 'Use printer',
  '等待点单 · 按 E': 'Wish active · Press E',
  '按 E 做饮品或点心': 'E: Brew drink or snack',
  '需要取纸 · 按 E': 'Papers needed · Press E',
  '按 E 领取文件': 'E: Print documents',
};
