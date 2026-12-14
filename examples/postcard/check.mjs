// 버튼을 누르기 전, 첫 클릭 뒤, 다시 누른 뒤의 차이를 확인한다.
// 지정한 변수·오브젝트의 id로 읽는다. 값이나 위치를 시험 코드로 바꾸지 않는다.
export default async ({ expect, click, shot }) => {
    const first = await expect('첫 쪽이 보인다',
        s => s.num('page') === 1 && s.objects.letter.visible && s.objects.letter.text.includes('누르면'));
    await click(0, 0);
    await expect('한 번 누르면 두 번째 문장으로 바뀐다',
        s => s.num('page') === 2 && s.objects.letter.text === '오늘은 바람이 먼저 안부를 전했어요');
    await shot('편지');
    await click(0, 0);
    await expect('다시 누르면 첫 문장으로 돌아온다',
        s => s.num('page') === 1 && s.objects.letter.text === first.objects.letter.text);
};
