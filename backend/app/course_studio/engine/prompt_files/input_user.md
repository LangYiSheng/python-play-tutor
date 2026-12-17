{blocks}
{knowledge}
题干用两三句口语描述任务，正确规则和程序输出类型一致。不要逐句翻译代码、暗示答案或要求页面无法检验的额外条件。题卡会另行展示目标结果或异常名称。解析用 witness 手算，讲清关键一步，bug 说明应得结果与实得结果。核对每个分支、下标、取余和边界，避免无依据地声称只能有一种答案。
严格按下面的层级输出。示例只演示数据结构，不照搬题材。每道都要有 structure 和 answer，不能把 code、setup、goal 等提到外层。
{{"questions":[{{"type":"code_input","title":"简短题名","question":"每买满三件送一件。给出一个购买数量，让程序算错赠品数量。","page_number":1,"difficulty":"中","knowledge_points":["知识点原名"],"structure":{{"version":2,"runner":"solve","input":{{"type":"integer","min":1,"max":30}},"parameter":"n","setup":"","code":"result = (n - 1) // 3","goal":{{"type":"bug","reference":"result = n // 3"}}}},"answer":{{"witness":6,"control":7}},"explanation":"买六件时刚好满两组，应送两件。程序先减一，五件只算一组，所以少送了一件。"}}]}}
parameter 是输入变量名。setup 可写空串。input.type 为 integer、integer_pair（两个整数的数组）、integer_list 或 string。整数和元素用 min、max，范围在 -10000 至 10000。列表或字符串用 min_length、max_length，最多分别 20 项、100 字符。每个输入必须符合约束。result 只允许安全整数、布尔值、短字符串、None 或最多 100 项的一维列表或元组。输入和预期值写成 JSON 原生值。难度用易、中、难。
仅引用下列实际材料的编号。每题优先考虑错误发现，适合倒推则用目标结果，适合排查异常再用异常触发。不设比例。
{notes}
