// 클릭으로 한 줄씩 펼치는 엽서. 별도 그림 파일이나 생성 도구가 필요 없다.
import { obj, textBox, when, if_, cmp, getVar, setVar, writeText } from '../../tools/lib/spec-dsl.mjs';
import { rect } from '../../tools/lib/sprite-gen.mjs';

const first = '편지를 누르면 한 줄이 더 펼쳐져요';
const next = '오늘은 바람이 먼저 안부를 전했어요';
const page = getVar('page');

export default {
    name: '바람의 편지',
    variables: [{ id: 'page', name: '쪽', value: 1, visible: false }],
    objects: [
        textBox('letter', first, {
            name: '편지', width: 370, height: 29, align: 'center',
            entity: { bgColor: '#fff4da', colour: '#164138' },
            script: [when.objectClick(), if_(cmp(page, '==', 1),
                [setVar('page', 2), writeText(next)],
                [setVar('page', 1), writeText(first)])],
        }),
        textBox('heading', '바 람 의   편 지', {
            name: '제목', y: 74, fontSize: 22, entity: { colour: '#fff4da' },
        }),
        textBox('hint', '한 번 더 누르면 첫 쪽으로', {
            name: '안내', y: -68, fontSize: 14, entity: { colour: '#bde1cf' },
        }),
        obj('paper', '바탕', {
            picture: rect(480, 270, '#14594a'),
            entity: { x: 0, y: 0, scaleX: 1, scaleY: 1 },
        }),
    ],
};
