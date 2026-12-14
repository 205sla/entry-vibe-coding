// First boot and real input. Game-specific collision and end-state tests
// live in tools/verify-bounce-ball.mjs.
export default async ({ read, key, expect }) => {
    const start = await read();
    await expect('공이 움직인다', s => s.objects.ball.y !== start.objects.ball.y);
    await key('ArrowLeft', true);
    const left = await expect('키를 누른 동안 패들이 왼쪽으로 여러 칸 이동한다',
        s => s.objects.paddle.x <= start.objects.paddle.x - 18);
    await key('ArrowLeft', false);
    await key('ArrowRight', true);
    await expect('반대 방향으로 이동한다', s => s.objects.paddle.x >= left.objects.paddle.x + 18);
    await key('ArrowRight', false);
    await expect('벽돌 복제본이 있다', s => s.objects.brick_template.clones.length > 0);
};
