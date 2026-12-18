以下是课件片段，只借用知识点。不要照搬课件里的长程序。
{notes}
{knowledge}
{blocks}
请按上面的题量依次出题。每道题只考一件事，给一组数据就能手算，学生不用写代码。题干讲清正确规则，不说错在哪。解析按教材例题的写法，讲清怎样想到这组输入、程序实际做了什么、为什么能达到目标。用易、中、难标难度。
优先出找错题。先按规则写对 reference，再改一处得到 code。错误只在特定数据下出现，例如漏掉边界值、重复值被多算、遇到并列时选错了位置。禁止在最终结果上无条件加减常数或直接把判断取反。找不到自然的逻辑漏洞时，改为倒推多步操作后的结果，避免直接返回首项、末项或长度。涉及越界、缺键、除零时可选异常触发，输入范围内应有正常情况。
优先用单个短整数列表 nums 作为唯一输入，元素值在 0 到 9，长度按题意选择。只有确实需要时才用整数 n 或字符串 s。input.type 分别是 integer_list、integer、string。整数和列表元素用 min 和 max 限制，列表与字符串用 min_length、max_length 限制长度。witness 写成一个合法的 JSON 原生值。
每份程序尽量 1~4 行，用最简单的语法，最后赋值给 result。变量全部在各自的程序中初始化。不要 import、del、推导式、位运算、lambda。禁止 random，随机问题用参数表示已抽到的序号或数列，核对取值范围或下标。集合可用 len、in、add、discard、intersection、union、difference，不遍历集合，不用 | & 或 isdisjoint。字典可用 get、pop 或方括号，只返回某个统计值，不返回字典或集合。
格式示范（题材不要照抄）。字段一律平铺，代码换行用反斜线 n，Python 内部字符串用单引号。只写本模式需要的字段。
{{"questions":[
{{"title":"谁可以入场","knowledge_points":["知识点原名"],"page_number":1,"difficulty":"中","mode":"bug","parameter":"nums","input":{{"type":"integer_list","min":0,"max":9,"min_length":1,"max_length":6}},"question":"名单中每人有一个积分，达到 5 分就能入场。填一份名单，让程序算错入场人数。","reference":"result = 0\nfor x in nums:\n    if x >= 5:\n        result += 1","code":"result = 0\nfor x in nums:\n    if x > 5:\n        result += 1","witness":[5,7],"explanation":"规则中的“达到 5 分”包括 5 分。要检验这个边界，可以让一人得 5 分，另一人得 7 分。两人都符合条件，人数应为 2。程序用 x > 5 判断，只有 7 分通过，所以只统计了 1 人。"}},
{{"title":"纸箱和余数","knowledge_points":["知识点原名"],"page_number":2,"difficulty":"中","mode":"target","parameter":"n","input":{{"type":"integer","min":10,"max":50}},"question":"每箱装 6 本书，把整箱数和剩下的本数相加。倒推一开始可能有几本书。","code":"result = n // 6 + n % 6","expected":7,"witness":22,"explanation":"把目标 7 拆成整箱数与余数的和。每箱装 6 本，余数只能是 0 到 5。可以取 3 箱、余 4 本，原有 3 × 6 + 4 = 22 本。代入可得 22 // 6 = 3，22 % 6 = 4，两数相加正好是 7。"}},
{{"title":"取下一项","knowledge_points":["知识点原名"],"page_number":3,"difficulty":"易","mode":"exception","parameter":"nums","input":{{"type":"integer_list","min":0,"max":9,"min_length":2,"max_length":6}},"question":"首项记录了要访问的位置。什么数据会让这个位置超出列表范围？","code":"result = nums[nums[0]]","error_type":"IndexError","witness":[2,5],"explanation":"程序先读取 nums[0]，再把读到的数当作下标。选一个长度为 2 的列表，把首项设为 2。对 [2, 5] 而言，nums[0] 等于 2，下一步就要访问 nums[2]。列表只有下标 0 和 1，因此触发 IndexError。"}}
]}}
最后只用 witness 这一组数据手算。找错时两份程序都要正常运行，解析写清应得结果、实际结果和原因。倒推时先算出结果再填 expected。异常题检查触发的确实是指定异常。解析先说明关键规则或边界，再代入参考输入写出必要的中间值与结论。切片说明起止下标和哪些字符被保留，异常说明出错的表达式及原因。倒推题先解释如何选值，再验算。只示范一种解，不暗示唯一。用变量名和原表达式，字符串带引号，别写字段名、套话或分栏标签。题干不可透露答案，不给输入增加系统无法检查的限制。
序列题可考虑首尾相同或不同、截取后计数、遗漏最后一项。不要对元组赋值。列表删除用 pop，不用 del。字符串方法用 split、join、count。随机数题给定一次抽取的候选值，判断范围或下标。题干不能假定输入必定合法又要求越界，不在程序里调用模块。集合可比较 len(A.intersection(B)) 和 len(A)，不使用 issubset、isdisjoint、位运算或直接遍历集合。字典题结果用一个数，例如不同键数量、次数、总分，禁止返回字典。程序保持简短，解析按需要分段。
页码必须属于相应知识点。只输出 JSON。
