// Only facts provable from the spec are errors. Hints can depend on intent,
// the engine build or the state when the code executes.
const operators = {
    calc_basic: ['PLUS', 'MINUS', 'MULTI', 'DIVIDE'],
    boolean_basic_operator: ['LESS', 'LESS_OR_EQUAL', 'GREATER', 'GREATER_OR_EQUAL', 'EQUAL', 'NOT_EQUAL'],
    boolean_and_or: ['AND', 'OR'],
    quotient_and_mod: ['QUOTIENT', 'MOD'],
    stretch_scale_size: ['WIDTH', 'HEIGHT'],
    repeat_while_true: ['until', 'while'],
};
const operands = {
    calc_basic: [0, 2], combine_something: [1, 3], boolean_basic_operator: [0, 2],
    boolean_and_or: [0, 2], repeat_while_true: [0], quotient_and_mod: [1, 3],
};
const listIndex = {
    value_of_index_from_list: 3, remove_value_from_list: 0,
    change_value_list_index: 1, insert_value_to_list: 2,
};

export function checkExpression(block, path, issues) {
    const { type, params = [], statements = [] } = block;
    const issue = (index, msg, severity = 'error') => issues.push({
        severity, path: index === null ? path : path + '.params[' + index + ']', msg: type + ': ' + msg,
    });
    if (Object.hasOwn(operands, type)) {
        for (const i of operands[type]) {
            if (params[i] == null) issue(i, '값이 빠졌습니다. 두 값의 계산은 calc(a, "+", b), 글자 연결은 combine(a, b)처럼 씁니다.');
        }
    }
    if (Object.hasOwn(operators, type)) {
        const index = type === 'quotient_and_mod' ? 5 : type === 'stretch_scale_size' ? 0 : 1;
        const op = params[index]?.__field ?? params[index];
        // Null repeat options occur in the engine's own default block.
        if (!(type === 'repeat_while_true' && op == null) && !operators[type].includes(op)) {
            issue(index, '연산 필드에는 다음 문자열 중 하나를 넣으세요. ' + operators[type].join(', '));
        }
    }
    if (type === 'when_some_key_pressed' || type === 'is_press_some_key') {
        const i = type === 'when_some_key_pressed' ? 1 : 0;
        if (params[i] == null) issue(i, "키가 없습니다. when.keyPressed('Space') 또는 isPressed('ArrowLeft')를 쓰세요.");
    }
    if (type === 'boolean_and_or') {
        for (const i of [0, 2]) {
            if (params[i]?.type === 'get_variable') {
                issue(i, '문자열 "0"도 여기서는 참입니다. 0/1 표시라면 cmp(getVar(id), "==", 1)로 비교하세요.', 'warning');
            }
        }
    }
    if (Object.hasOwn(listIndex, type)) {
        const i = listIndex[type], value = params[i];
        const n = ['number', 'text'].includes(value?.type) ? value.params?.[0] : value;
        if ((typeof n === 'number' || typeof n === 'string') && Number(n) < 1) {
            issue(i, '리스트의 첫 칸은 1입니다. 범위 밖 조회라면 실행 중 동작을 확인하세요.', 'warning');
        }
    }
    if (['_if', 'if_else'].includes(type) && statements.some(branch => !branch.length)) {
        issue(null, '빈 갈래를 실행하면 한 틱 더 걸릴 수 있습니다. 속도가 중요하면 조건을 뒤집고 빈 갈래를 빼세요.', 'warning');
    }
    for (const [i, value] of params.entries()) {
        if (typeof value === 'number' && !Number.isFinite(value)) {
            issue(i, '유한한 숫자가 필요합니다. getVar(id) + 1 대신 calc(getVar(id), "+", 1)을 쓰세요.');
        }
        if (typeof value === 'string' && value.includes('[object Object]')) {
            issue(i, '블록이 JavaScript에서 문자열로 바뀌었는지 확인하세요. 글자 연결은 combine(a, b)를 쓰세요.', 'warning');
        }
    }
}

export function checkObject(object, where, issues) {
    const error = (key, msg) => issues.push({ severity: 'error', path: where + '.' + key, msg });
    if (object.selectedPictureId != null && !object.pictures?.some?.(p => p?.id === object.selectedPictureId)) {
        error('selectedPictureId', '이 오브젝트의 pictures에 있는 id를 지정하거나 생략하세요.');
    }
    const { stageWidth, stageHeight } = object;
    const entity = object.entity || {};
    if (stageWidth != null || stageHeight != null) {
        const key = stageWidth != null ? 'stageWidth' : 'stageHeight';
        if (object.objectType === 'textBox') {
            error(key, '스프라이트의 표시 크기입니다. 글상자에는 width와 height를 쓰세요.');
        }
        for (const size of ['stageWidth', 'stageHeight']) {
            if (object[size] != null && (!Number.isFinite(object[size]) || object[size] <= 0)) {
                error(size, '무대에서 보일 크기는 0보다 큰 숫자로 지정하세요.');
            }
        }
        if (['scaleX', 'scaleY', 'width', 'height'].some(k => entity[k] != null)) {
            error(key, '무대 크기를 지정했다면 entity의 width, height, scaleX, scaleY는 생략하세요.');
        }
    } else if (object.objectType !== 'textBox' && (entity.width != null || entity.height != null)
        && entity.scaleX == null && entity.scaleY == null) {
        issues.push({ path: where + '.entity', severity: 'warning',
            msg: 'width와 height만 바꾸면 그림의 표시 크기와 기준점이 어긋날 수 있습니다. 무대에서 폭 32로 보이려면 obj 옵션에 stageWidth: 32를 두고 entity의 크기와 기준점은 생략하세요.' });
    }
    if (object.objectType !== 'textBox') return;
    if (typeof object.text === 'object' && object.text !== null) {
        error('text', '초깃값은 글자입니다. 실행 중 값은 when.run() 다음에 writeText(getVar(id))로 쓰세요.');
    }
    const { textAlign, font, fontSize } = object.entity || {};
    if (textAlign !== undefined && ![0, 1, 2].includes(textAlign)) {
        error('entity.textAlign', '0(가운데), 1(왼쪽), 2(오른쪽) 중 숫자를 쓰세요. 상자 위치는 entity.x입니다.');
    }
    if ((font !== undefined && (typeof font !== 'string' || /(?:NaN|undefined)px/.test(font))) ||
        (fontSize !== undefined && !(Number(fontSize) > 0))) {
        error('entity.font', '예: font: "18px NanumGothic". 크기는 0보다 커야 합니다.');
    }
}
