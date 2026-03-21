const modules = [
  {
    id: "main",
    name: "主程序骨架",
    tag: "main.c",
    subtitle: "比赛时第一块要能闭眼写出来",
    summary: "负责全局变量、四个处理函数、定时器中断、串口中断和主循环。",
    flow: "初始化四连 -> while 四连 -> 中断里做慢速计数和扫描刷新",
    remember: [
      "初始化顺序是 `System_Init -> Uart_Init -> Timer0Init -> Set_Rtc(ucRtc)`。",
      "主循环顺序是 `Key_Proc -> Seg_Proc -> Led_Proc -> Uart_Proc`。",
      "按键状态更新公式是 `Down/Up = 当前值 与 旧值异或` 那一套。",
      "Timer0 中断里先累加慢速计数，再做 `Seg_Pos` 扫描，最后 `Led_Disp(ucLed)`。"
    ],
    pitfalls: [
      "`Key_Slow_Down` 和 `Seg_Slow_Down` 的阈值别背反。",
      "`Seg_Buf[Seg_Pos] > 20` 时说明带小数点，要减 `','`。",
      "串口中断读的是 `SBUF`，并且要把 `RI` 清零。"
    ],
    mnemonic: "四个初始化，四个轮询，两个中断：主函数像流水线，中断像时钟心跳。",
    source: `unsigned char Key_Val, Key_Down, Key_Old, Key_Up;
unsigned char Key_Slow_Down;
unsigned char Seg_Buf[8] = {10,10,10,10,10,10,10,10};
unsigned char Seg_Pos;
idata unsigned int Seg_Slow_Down;
idata unsigned char ucLed[8] = {0,0,0,0,0,0,0,0};
idata unsigned char ucRtc[] = {23,59,01};

void Key_Proc()
{
    if (Key_Slow_Down < 10) return;
    Key_Slow_Down = 0;

    Key_Val  = Key_Read();
    Key_Down = Key_Val & (Key_Old ^ Key_Val);
    Key_Up   = ~Key_Val & (Key_Old ^ Key_Val);
    Key_Old  = Key_Val;
}

void Seg_Proc()
{
    if (Seg_Slow_Down < 500) return;
    Seg_Slow_Down = 0;
    Read_Rtc(ucRtc);

    Seg_Buf[0] = ucRtc[0] / 16;
    Seg_Buf[1] = ucRtc[0] % 16;
    Seg_Buf[2] = 11;
    Seg_Buf[3] = ucRtc[1] / 16;
    Seg_Buf[4] = ucRtc[1] % 16;
    Seg_Buf[5] = 11;
    Seg_Buf[6] = ucRtc[2] / 16;
    Seg_Buf[7] = ucRtc[2] % 16;
}

void Timer0Server() interrupt 1
{
    Key_Slow_Down++;
    Seg_Slow_Down++;

    if (++Seg_Pos == 8) Seg_Pos = 0;
    if (Seg_Buf[Seg_Pos] > 20)
        Seg_Disp(Seg_Pos, Seg_Buf[Seg_Pos] - ',', 1);
    else
        Seg_Disp(Seg_Pos, Seg_Buf[Seg_Pos], 0);
    Led_Disp(ucLed);
}

void Uart1Server() interrupt 4
{
    if (RI == 1)
    {
        Uart_Recv[Uart_Recv_Index] = SBUF;
        Uart_Recv_Index++;
        RI = 0;
    }
}

void main()
{
    System_Init();
    Uart_Init();
    Timer0Init();
    Set_Rtc(ucRtc);
    while (1)
    {
        Key_Proc();
        Seg_Proc();
        Led_Proc();
        Uart_Proc();
    }
}`
  },
  {
    id: "key",
    name: "矩阵按键",
    tag: "Key.c",
    subtitle: "背的是行列拉低的扫描节奏",
    summary: "通过 `P44 / P42 / P35` 依次拉低，读取 `P33~P30` 得到按键值。",
    flow: "关定时器计数 -> 三行扫描 -> 恢复 P3 -> 开定时器计数",
    remember: [
      "开始先 `AUXR &= ~(0x10)`，结束再 `AUXR |= 0x10`。",
      "第一行对应按键 4~7，第二行 8~11，第三行 12~15。",
      "扫描结束后 `P3 = 0xff` 做复位。"
    ],
    pitfalls: [
      "不是每次都累加，是读到哪个就把 `temp` 置成对应键值。",
      "模板里第四行被注释掉了，别考场上凭感觉写出来。"
    ],
    mnemonic: "三次拉低，四次判读，最后复位 P3。",
    source: `unsigned char Key_Read()
{
    unsigned char temp = 0;
    AUXR &= ~(0x10);

    P44 = 0; P42 = 1; P35 = 1;
    if (P33 == 0) temp = 4;
    if (P32 == 0) temp = 5;
    if (P31 == 0) temp = 6;
    if (P30 == 0) temp = 7;

    P44 = 1; P42 = 0; P35 = 1;
    if (P33 == 0) temp = 8;
    if (P32 == 0) temp = 9;
    if (P31 == 0) temp = 10;
    if (P30 == 0) temp = 11;

    P44 = 1; P42 = 1; P35 = 0;
    if (P33 == 0) temp = 12;
    if (P32 == 0) temp = 13;
    if (P31 == 0) temp = 14;
    if (P30 == 0) temp = 15;

    P3 = 0xff;
    AUXR |= 0x10;
    return temp;
}`
  },
  {
    id: "seg",
    name: "数码管显示",
    tag: "Seg.c",
    subtitle: "背数组 + 三次锁存",
    summary: "用 `seg_dula` 和 `seg_wela` 两个表驱动数码管，位选和段选分别锁存。",
    flow: "先灭屏 -> 位选锁存 -> 段选锁存 -> 小数点处理 -> 再次位选",
    remember: [
      "`seg_dula` 负责字形码，`seg_wela` 负责位选。",
      "位选锁存对应 `0xe0`，段选锁存对应 `0xc0`。",
      "带小数点时 `P0 &= 0x7f`。"
    ],
    pitfalls: [
      "顺序不能乱，不然会串位或者残影。",
      "模板参数是老式 C 写法，实际背诵时你可以记成 3 个参数都传进来。"
    ],
    mnemonic: "空屏，选位，写段，点点，再锁位。",
    source: `unsigned char seg_dula[] = {0xc0,0xf9,0xa4,0xb0,0x99,0x92,0x82,0xf8,0x80,0x90,0xff,0xbf};
unsigned char seg_wela[] = {0x01,0x02,0x04,0x08,0x10,0x20,0x40,0x80};

void Seg_Disp(unsigned char wela, unsigned char dula, bit point)
{
    unsigned char temp;
    P0 = 0xff;

    temp = P2 & 0x1f;
    temp = temp | 0xe0;
    P2 = temp;
    temp = P2 & 0x1f;
    P2 = temp;

    P0 = seg_wela[wela];

    temp = P2 & 0x1f;
    temp = temp | 0xc0;
    P2 = temp;
    temp = P2 & 0x1f;
    P2 = temp;

    P0 = seg_dula[dula];
    if (point) P0 &= 0x7f;

    temp = P2 & 0x1f;
    temp = temp | 0xe0;
    P2 = temp;
    temp = P2 & 0x1f;
    P2 = temp;
}`
  },
  {
    id: "led",
    name: "LED / 蜂鸣器 / 继电器 / 电机",
    tag: "Led.c",
    subtitle: "记住位拼接和锁存口地址",
    summary: "LED 用一个 8 位数组拼成 `temp_1`，蜂鸣器/继电器/电机共用 `temp_0`。",
    flow: "拼位 -> 写 P0 -> 通过 P2 选择锁存器 -> 缓存旧值避免重复刷新",
    remember: [
      "LED 锁存口是 `0x80`。",
      "蜂鸣器、继电器、电机走的是 `0xa0`。",
      "`Beep` 用 `0x40`，`Relay` 用 `0x10`，`MOTOR` 用 `0x20`。"
    ],
    pitfalls: [
      "`Led_Disp` 最终写的是 `P0 = ~temp_1`，因为 LED 低电平点亮。",
      "每个函数都比较 `temp_old_x`，这是为了减少重复写锁存器。"
    ],
    mnemonic: "LED 走 0x80，外设走 0xa0；蜂 40，继 10，机 20。",
    source: `idata unsigned char temp_1 = 0x00;
idata unsigned char temp_old_1 = 0xff;

void Led_Disp(unsigned char *ucLed)
{
    unsigned char temp;
    temp_1 = 0x00;
    temp_1 = (ucLed[0] << 0) | (ucLed[1] << 1) | (ucLed[2] << 2) | (ucLed[3] << 3) |
             (ucLed[4] << 4) | (ucLed[5] << 5) | (ucLed[6] << 6) | (ucLed[7] << 7);
    if (temp_1 != temp_old_1)
    {
        P0 = ~temp_1;
        temp = P2 & 0x1f;
        temp = temp | 0x80;
        P2 = temp;
        temp = P2 & 0x1f;
        P2 = temp;
        temp_old_1 = temp_1;
    }
}

void Beep(bit enable)
{
    if (enable) temp_0 |= 0x40;
    else temp_0 &= ~(0x40);
}

void Relay(bit enable)
{
    if (enable) temp_0 |= 0x10;
    else temp_0 &= ~(0x10);
}

void MOTOR(bit enable)
{
    if (enable) temp_0 |= 0x20;
    else temp_0 &= ~(0x20);
}`
  },
  {
    id: "init",
    name: "系统初始化",
    tag: "Init.c",
    subtitle: "典型的两次锁存初始化",
    summary: "开机后先把 P0/P2 相关锁存器初始化，避免外设乱闪。",
    flow: "P0 先全 1 -> 锁存 LED -> P0 清 0 -> 锁存外设",
    remember: [
      "第一段操作口令是 `0x80`。",
      "第二段操作口令是 `0xa0`。",
      "每次都是 `temp = P2 & 0x1f` 保留低五位。"
    ],
    pitfalls: [
      "不要忘了中间 `P0 = 0x00` 这一步，很多人会少写。",
      "这块代码很短，但属于模板的固定落点。"
    ],
    mnemonic: "先关灯，再清外设；两段锁存都保留 P2 低五位。",
    source: `void System_Init()
{
    unsigned char temp;

    P0 = 0xff;
    temp = P2 & 0x1f;
    temp = temp | 0x80;
    P2 = temp;
    temp = P2 & 0x1f;
    P2 = temp;

    P0 = 0x00;
    temp = P2 & 0x1f;
    temp = temp | 0xa0;
    P2 = temp;
    temp = P2 & 0x1f;
    P2 = temp;
}`
  },
  {
    id: "uart",
    name: "串口",
    tag: "Uart.c",
    subtitle: "初始化不长，但主循环和中断要成对记",
    summary: "负责串口初始化、`putchar` 重定向，以及主程序里的接收缓冲处理。",
    flow: "初始化寄存器 -> 开串口中断 -> 中断接收 -> 主循环判断超时清缓冲",
    remember: [
      "`SCON = 0x50`，串口工作模式固定要记住。",
      "`ES = 1; EA = 1;` 是开串口中断和总中断。",
      "`putchar` 的等待条件是 `while (TI == 0);`。"
    ],
    pitfalls: [
      "模板里 `Uart_Proc` 判断的是 `Uart_Rx_Index` 和 `Uart_Recv_Tick`，别和 `Uart_Recv_Index` 混掉。",
      "串口 1 中断号是 `interrupt 4`。"
    ],
    mnemonic: "初始化靠 T2，收数靠 RI，发数等 TI。",
    source: `void Uart_Init(void)
{
    SCON = 0x50;
    AUXR |= 0x01;
    AUXR &= 0xFB;
    T2L = 0xE6;
    T2H = 0xFF;
    AUXR |= 0x10;
    ES = 1;
    EA = 1;
}

extern char putchar(char ch)
{
    SBUF = ch;
    while (TI == 0);
    TI = 0;
    return ch;
}

void Uart_Proc()
{
    if (Uart_Rx_Index == 0) return;
    if (Uart_Recv_Tick >= 10)
    {
        Uart_Recv_Tick = 0;
        Uart_Rx_Flag = 0;
        memset(Uart_Buf, 0, Uart_Rx_Index);
        Uart_Rx_Index = 0;
    }
}`
  },
  {
    id: "ds1302",
    name: "DS1302 时钟",
    tag: "ds1302.c",
    subtitle: "背写时序和 BCD 转换",
    summary: "底层 bit-bang 发送/读取一个字节，上层封装 `Set_Rtc` 和 `Read_Rtc`。",
    flow: "RST 拉起 -> 发地址/数据 -> 关 RST；读写时都按 8 位移位完成",
    remember: [
      "`Write_Ds1302_Byte(0x8e, 0x00)` 是先关写保护。",
      "`Write_Ds1302_Byte(0x80, 0x80)` 是停时钟。",
      "BCD 转换公式：`高四位 * 10 + 低四位`。"
    ],
    pitfalls: [
      "`Read_Rtc` 里会先 `EA = 0`，避免时序被中断打断。",
      "设置时间时地址是 `0x84 - 2 * i`，读取是 `0x85 - 2 * i`。"
    ],
    mnemonic: "先解锁，再停钟，再按秒分时写 BCD。",
    source: `void Write_Ds1302(unsigned char temp)
{
    unsigned char i;
    for (i = 0; i < 8; i++)
    {
        SCK = 0;
        SDA = temp & 0x01;
        temp >>= 1;
        SCK = 1;
    }
}

void Set_Rtc(unsigned char *ucRtc)
{
    unsigned char i;
    Write_Ds1302_Byte(0x8e, 0x00);
    Write_Ds1302_Byte(0x80, 0x80);
    for (i = 0; i < 3; i++)
        Write_Ds1302_Byte(0x84 - 2 * i, ucRtc[i] / 10 % 10 << 4 | ucRtc[i] % 10);
    Write_Ds1302_Byte(0x8e, 0x80);
}

void Read_Rtc(unsigned char *ucRtc)
{
    unsigned char i;
    unsigned temp;
    EA = 0;
    for (i = 0; i < 3; i++)
    {
        temp = Read_Ds1302_Byte(0x85 - 2 * i);
        ucRtc[i] = temp / 16 * 10 + temp % 16;
    }
    EA = 1;
}`
  },
  {
    id: "iic",
    name: "I2C / ADC / DAC / EEPROM",
    tag: "iic.c",
    subtitle: "起始、停止、收发、应答是一个完整套路",
    summary: "先搭好 I2C 基础时序，再上层封装 ADC、DAC、EEPROM 读写。",
    flow: "Start -> SendByte -> WaitAck -> Receive/Ack -> Stop",
    remember: [
      "`scl = P2 ^ 0`，`sda = P2 ^ 1`。",
      "ADC/DAC 设备地址用的是 `0x90/0x91`。",
      "EEPROM 写读地址用的是 `0xa0/0xa1`。"
    ],
    pitfalls: [
      "`I2CReceiveByte` 里每读一位都要先 `scl = 1` 再左移。",
      "EEPROM 写完要留延时，不然读出来可能还是旧值。"
    ],
    mnemonic: "I2C 四件套：起始、发字节、等应答、停止；上层协议只是换地址和数据。",
    source: `void I2CStart(void)
{
    sda = 1;
    scl = 1;
    I2C_Delay(DELAY_TIME);
    sda = 0;
    I2C_Delay(DELAY_TIME);
    scl = 0;
}

void I2CStop(void)
{
    sda = 0;
    scl = 1;
    I2C_Delay(DELAY_TIME);
    sda = 1;
    I2C_Delay(DELAY_TIME);
}

unsigned char Ad_Read(unsigned char addr)
{
    unsigned char temp;
    I2CStart();
    I2CSendByte(0x90);
    I2CWaitAck();
    I2CSendByte(addr);
    I2CWaitAck();

    I2CStart();
    I2CSendByte(0x91);
    I2CWaitAck();
    temp = I2CReceiveByte();
    I2CSendAck(1);
    I2CStop();
    return temp;
}

void EEPROM_Read(unsigned char *str, unsigned char addr, unsigned char num)
{
    I2CStart();
    I2CSendByte(0xa0);
    I2CWaitAck();
    I2CSendByte(addr);
    I2CWaitAck();

    I2CStart();
    I2CSendByte(0xa1);
    I2CWaitAck();
    while (num--)
    {
        *str++ = I2CReceiveByte();
        if (num) I2CSendAck(0);
        else I2CSendAck(1);
    }
    I2CStop();
}`
  },
  {
    id: "onewire",
    name: "DS18B20 单总线",
    tag: "onewire.c",
    subtitle: "背初始化、写位、读位和温度转换命令",
    summary: "封装了单总线时序和读取温度的上层函数 `rd_temperature`。",
    flow: "复位 -> 跳过 ROM -> 启动转换 -> 再复位 -> 读暂存器",
    remember: [
      "`DQ = P1 ^ 4`。",
      "温度读取命令顺序：`0xcc -> 0x44 -> 延时 -> 0xcc -> 0xbe`。",
      "最终换算是 `* 0.0625`。"
    ],
    pitfalls: [
      "`Read_DS18B20` 里是先 `dat >>= 1` 再补最高位。",
      "`init_ds18b20` 返回的是存在脉冲标志。"
    ],
    mnemonic: "先转温，再读温；CC 跳 ROM，44 转换，BE 读结果。",
    source: `bit init_ds18b20(void)
{
    bit initflag = 0;
    DQ = 1;
    Delay_OneWire(12);
    DQ = 0;
    Delay_OneWire(80);
    DQ = 1;
    Delay_OneWire(10);
    initflag = DQ;
    Delay_OneWire(5);
    return initflag;
}

float rd_temperature()
{
    unsigned char low, high;
    init_ds18b20();
    Write_DS18B20(0xcc);
    Write_DS18B20(0x44);
    Delay_OneWire(200);
    init_ds18b20();
    Write_DS18B20(0xcc);
    Write_DS18B20(0xbe);
    low = Read_DS18B20();
    high = Read_DS18B20();
    return (float)(high << 8 | low) * 0.0625;
}`
  },
  {
    id: "ultrasound",
    name: "超声波",
    tag: "ultrasound.c",
    subtitle: "核心是发 8 个脉冲和测回响时间",
    summary: "用 `Tx` 发送 8 个方波，用 `Rx` 等待回响，再用 PCA 计时换算距离。",
    flow: "关中断发波 -> 清计数器 -> 开始计时 -> 等回响或溢出 -> 换算距离",
    remember: [
      "`Tx = P1 ^ 0`，`Rx = P1 ^ 1`。",
      "`Ut_Wave_Init()` 会发送 8 个脉冲。",
      "距离换算返回的是 `time * 0.017`。"
    ],
    pitfalls: [
      "`CF == 0` 才表示没有溢出，可以正常算距离。",
      "发波时先 `EA = 0`，结束后再 `EA = 1`。"
    ],
    mnemonic: "先发八拍，再等回响；没溢出就换距离，溢出了就返回 0。",
    source: `void Ut_Wave_Init()
{
    unsigned char i;
    EA = 0;
    for (i = 0; i < 8; i++)
    {
        Tx = 1;
        Delay12us();
        Tx = 0;
        Delay12us();
    }
    EA = 1;
}

unsigned char Ut_Wave_Data()
{
    unsigned int time;
    CMOD = 0x00;
    CH = CL = 0;
    Ut_Wave_Init();
    CR = 1;
    while ((Rx == 1) && (CF == 0));
    CR = 0;
    if (CF == 0)
    {
        time = CH << 8 | CL;
        return (time * 0.017);
    }
    CF = 0;
    return 0;
}`
  }
];

const routes = [
  {
    title: "先背 `main.c` 的框架",
    desc: "只看函数名和调用顺序，把初始化四连、主循环四连、中断两个函数先默写顺。"
  },
  {
    title: "把 `Key + Seg + Timer0` 连成一条线",
    desc: "按键扫描和数码管扫描都挂在 1ms 节奏上，这一块是最常考也最值得先稳住的。"
  },
  {
    title: "再背 `Init + Led` 的锁存套路",
    desc: "`P0` 写数据，`P2` 切锁存器，`0x80 / 0xa0 / 0xc0 / 0xe0` 要形成条件反射。"
  },
  {
    title: "最后收协议驱动",
    desc: "`Uart / DS1302 / I2C / 单总线 / 超声波` 本质都是固定时序，考前重点回忆命令字和地址。"
  }
];

const flashcards = [
  {
    question: "主函数里的初始化顺序是什么？",
    hint: "一共 4 个调用，从底层到外设。",
    answer: "`System_Init -> Uart_Init -> Timer0Init -> Set_Rtc(ucRtc)`"
  },
  {
    question: "主循环里那四个处理函数的顺序是什么？",
    hint: "键盘、显示、灯、串口。",
    answer: "`Key_Proc -> Seg_Proc -> Led_Proc -> Uart_Proc`"
  },
  {
    question: "按键按下沿和抬起沿的两条公式分别怎么写？",
    hint: "都和 `Key_Old ^ Key_Val` 有关。",
    answer: "`Key_Down = Key_Val & (Key_Old ^ Key_Val)`，`Key_Up = ~Key_Val & (Key_Old ^ Key_Val)`"
  },
  {
    question: "数码管位选锁存和段选锁存分别对应哪个口令？",
    hint: "都是改 P2 的高三位。",
    answer: "位选是 `0xe0`，段选是 `0xc0`。"
  },
  {
    question: "LED 驱动和蜂鸣器/继电器/电机驱动分别走哪个锁存器？",
    hint: "一个是灯，一个是外设。",
    answer: "LED 走 `0x80`，蜂鸣器/继电器/电机走 `0xa0`。"
  },
  {
    question: "串口发送为什么能直接用 `printf`？",
    hint: "因为重定向了一个标准函数。",
    answer: "因为模板实现了 `extern char putchar(char ch)`，向 `SBUF` 写数据并等待 `TI`。"
  },
  {
    question: "DS1302 设置时间前为什么先写 `0x8e, 0x00`？",
    hint: "这是一个保护位。",
    answer: "先关闭写保护，后面才能写时分秒寄存器。"
  },
  {
    question: "DS18B20 读取温度的关键命令顺序是什么？",
    hint: "跳过 ROM，启动转换，再读暂存器。",
    answer: "`0xcc -> 0x44 -> 延时 -> 0xcc -> 0xbe`"
  },
  {
    question: "I2C 的上层设备地址有哪些最容易背混？",
    hint: "ADC/DAC 和 EEPROM 两组。",
    answer: "ADC/DAC 常用 `0x90 / 0x91`，EEPROM 常用 `0xa0 / 0xa1`。"
  },
  {
    question: "超声波测距函数什么时候返回 0？",
    hint: "跟 PCA 溢出标志有关。",
    answer: "当 `CF != 0`，说明等待回响时溢出了，函数会清 `CF` 并返回 0。"
  }
];

const blankExercises = [
  {
    title: "主函数初始化四连",
    hint: "把 4 个初始化函数补齐。",
    template: `void main()
{
    [[0]]();
    [[1]]();
    [[2]]();
    [[3]](ucRtc);
}`,
    answers: ["System_Init", "Uart_Init", "Timer0Init", "Set_Rtc"]
  },
  {
    title: "主循环四连",
    hint: "顺序不能背反。",
    template: `while (1)
{
    [[0]]();
    [[1]]();
    [[2]]();
    [[3]]();
}`,
    answers: ["Key_Proc", "Seg_Proc", "Led_Proc", "Uart_Proc"]
  },
  {
    title: "按键沿检测",
    hint: "都基于新旧值异或。",
    template: `Key_Val  = [[0]]();
Key_Down = Key_Val & ([[1]] ^ Key_Val);
Key_Up   = ~Key_Val & ([[2]] ^ Key_Val);
[[3]] = Key_Val;`,
    answers: ["Key_Read", "Key_Old", "Key_Old", "Key_Old"]
  },
  {
    title: "Timer0 核心刷新",
    hint: "先计数，再扫描，再显示。",
    template: `if (++[[0]] == 8) [[1]] = 0;
if (Seg_Buf[Seg_Pos] > 20)
    [[2]](Seg_Pos, Seg_Buf[Seg_Pos] - ',', 1);
else
    [[3]](Seg_Pos, Seg_Buf[Seg_Pos], 0);
[[4]](ucLed);`,
    answers: ["Seg_Pos", "Seg_Pos", "Seg_Disp", "Seg_Disp", "Led_Disp"]
  },
  {
    title: "数码管锁存口令",
    hint: "位选和段选只差一个高位组合。",
    template: `temp = P2 & 0x1f;
temp = temp | [[0]];
P2 = temp;

temp = P2 & 0x1f;
temp = temp | [[1]];
P2 = temp;`,
    answers: ["0xe0", "0xc0"]
  },
  {
    title: "LED 和外设位控制",
    hint: "蜂鸣器、继电器、电机的位掩码要背熟。",
    template: `if (enable) temp_0 |= [[0]];   // Beep
if (enable) temp_0 |= [[1]];   // Relay
if (enable) temp_0 |= [[2]];   // MOTOR`,
    answers: ["0x40", "0x10", "0x20"]
  },
  {
    title: "DS1302 设置 RTC",
    hint: "先解写保护，再停钟，再写入。",
    template: `[[0]](0x8e, 0x00);
[[1]](0x80, 0x80);
for (i = 0; i < 3; i++)
    [[2]](0x84 - 2 * i, ucRtc[i] / 10 % 10 << 4 | ucRtc[i] % 10);`,
    answers: ["Write_Ds1302_Byte", "Write_Ds1302_Byte", "Write_Ds1302_Byte"]
  },
  {
    title: "I2C 常用设备地址",
    hint: "ADC 和 EEPROM 两组地址。",
    template: `I2CSendByte([[0]]);  // ADC/DAC write
I2CSendByte([[1]]);  // ADC read
I2CSendByte([[2]]);  // EEPROM write
I2CSendByte([[3]]);  // EEPROM read`,
    answers: ["0x90", "0x91", "0xa0", "0xa1"]
  },
  {
    title: "DS18B20 读取温度",
    hint: "跳 ROM，启动转换，再跳 ROM 读暂存器。",
    template: `Write_DS18B20([[0]]);
Write_DS18B20([[1]]);
Delay_OneWire(200);
Write_DS18B20([[2]]);
Write_DS18B20([[3]]);`,
    answers: ["0xcc", "0x44", "0xcc", "0xbe"]
  }
];

const dictationExercises = [
  {
    title: "主函数主干",
    module: "主程序骨架",
    hint: "这一段要练到比赛时可以直接默写出来，不需要再想顺序。",
    checklist: [
      "初始化四连必须完整",
      "主循环四连顺序不能错",
      "函数名大小写和下划线要对"
    ],
    mustInclude: ["System_Init", "Uart_Init", "Timer0Init", "Set_Rtc", "Key_Proc", "Seg_Proc", "Led_Proc", "Uart_Proc"],
    answer: `void main()
{
    System_Init();
    Uart_Init();
    Timer0Init();
    Set_Rtc(ucRtc);
    while (1)
    {
        Key_Proc();
        Seg_Proc();
        Led_Proc();
        Uart_Proc();
    }
}`
  },
  {
    title: "Key_Read 整段扫描",
    module: "矩阵按键",
    hint: "重点记三次拉低扫描和最后恢复 P3。",
    checklist: [
      "开头先关定时器计数，结尾再恢复",
      "三组扫描分别对应 4~7、8~11、12~15",
      "别漏 `P3 = 0xff`"
    ],
    mustInclude: ["AUXR", "P44", "P42", "P35", "P3", "return"],
    answer: `unsigned char Key_Read()
{
    unsigned char temp = 0;
    AUXR &= ~(0x10);

    P44 = 0; P42 = 1; P35 = 1;
    if (P33 == 0) temp = 4;
    if (P32 == 0) temp = 5;
    if (P31 == 0) temp = 6;
    if (P30 == 0) temp = 7;

    P44 = 1; P42 = 0; P35 = 1;
    if (P33 == 0) temp = 8;
    if (P32 == 0) temp = 9;
    if (P31 == 0) temp = 10;
    if (P30 == 0) temp = 11;

    P44 = 1; P42 = 1; P35 = 0;
    if (P33 == 0) temp = 12;
    if (P32 == 0) temp = 13;
    if (P31 == 0) temp = 14;
    if (P30 == 0) temp = 15;

    P3 = 0xff;
    AUXR |= 0x10;
    return temp;
}`
  },
  {
    title: "Seg_Disp 整段显示",
    module: "数码管显示",
    hint: "这段最容易错的是三次锁存顺序和小数点处理。",
    checklist: [
      "先灭屏，再位选，再段选",
      "位选口令是 `0xe0`，段选口令是 `0xc0`",
      "带小数点时要 `P0 &= 0x7f`"
    ],
    mustInclude: ["P0", "P2", "0xe0", "0xc0", "point"],
    answer: `void Seg_Disp(unsigned char wela, unsigned char dula, bit point)
{
    unsigned char temp;
    P0 = 0xff;

    temp = P2 & 0x1f;
    temp = temp | 0xe0;
    P2 = temp;
    temp = P2 & 0x1f;
    P2 = temp;

    P0 = seg_wela[wela];

    temp = P2 & 0x1f;
    temp = temp | 0xc0;
    P2 = temp;
    temp = P2 & 0x1f;
    P2 = temp;

    P0 = seg_dula[dula];
    if (point) P0 &= 0x7f;

    temp = P2 & 0x1f;
    temp = temp | 0xe0;
    P2 = temp;
    temp = P2 & 0x1f;
    P2 = temp;
}`
  },
  {
    title: "Uart_Init + putchar",
    module: "串口",
    hint: "串口这段不长，但寄存器和等待条件最容易混。",
    checklist: [
      "`SCON = 0x50` 要准确",
      "初始化里要开 ES 和 EA",
      "`putchar` 等待的是 `TI == 0`"
    ],
    mustInclude: ["SCON", "T2L", "T2H", "ES", "EA", "SBUF", "TI"],
    answer: `void Uart_Init(void)
{
    SCON = 0x50;
    AUXR |= 0x01;
    AUXR &= 0xFB;
    T2L = 0xE6;
    T2H = 0xFF;
    AUXR |= 0x10;
    ES = 1;
    EA = 1;
}

extern char putchar(char ch)
{
    SBUF = ch;
    while (TI == 0);
    TI = 0;
    return ch;
}`
  },
  {
    title: "DS1302 读写 RTC",
    module: "DS1302 时钟",
    hint: "记忆点是写保护、停钟、BCD 转换和读 RTC 前关中断。",
    checklist: [
      "设置时间前先关写保护",
      "写 RTC 的时候做 BCD 拼接",
      "读 RTC 时 `EA = 0` 到 `EA = 1`"
    ],
    mustInclude: ["Write_Ds1302_Byte", "Read_Ds1302_Byte", "EA", "0x8e", "0x80"],
    answer: `void Set_Rtc(unsigned char *ucRtc)
{
    unsigned char i;
    Write_Ds1302_Byte(0x8e, 0x00);
    Write_Ds1302_Byte(0x80, 0x80);
    for (i = 0; i < 3; i++)
        Write_Ds1302_Byte(0x84 - 2 * i, ucRtc[i] / 10 % 10 << 4 | ucRtc[i] % 10);
    Write_Ds1302_Byte(0x8e, 0x80);
}

void Read_Rtc(unsigned char *ucRtc)
{
    unsigned char i;
    unsigned temp;
    EA = 0;
    for (i = 0; i < 3; i++)
    {
        temp = Read_Ds1302_Byte(0x85 - 2 * i);
        ucRtc[i] = temp / 16 * 10 + temp % 16;
    }
    EA = 1;
}`
  },
  {
    title: "DS18B20 温度读取",
    module: "DS18B20 单总线",
    hint: "这段要记的是命令顺序，不是机械抄代码。",
    checklist: [
      "先跳 ROM 再启动转换",
      "延时后再次复位并读暂存器",
      "最后乘 `0.0625`"
    ],
    mustInclude: ["init_ds18b20", "Write_DS18B20", "0xcc", "0x44", "0xbe", "0.0625"],
    answer: `float rd_temperature()
{
    unsigned char low, high;
    init_ds18b20();
    Write_DS18B20(0xcc);
    Write_DS18B20(0x44);
    Delay_OneWire(200);
    init_ds18b20();
    Write_DS18B20(0xcc);
    Write_DS18B20(0xbe);
    low = Read_DS18B20();
    high = Read_DS18B20();
    return (float)(high << 8 | low) * 0.0625;
}`
  }
];

const studyPlan = [
  {
    day: 1,
    title: "先把主框架钉死",
    focus: "只背 `main.c` 的固定骨架，不求细节全会，但顺序必须 100% 正确。",
    modules: ["主程序骨架"],
    tasks: [
      "默写初始化四连和主循环四连各 3 遍。",
      "把 `Key_Proc / Seg_Proc / Led_Proc / Uart_Proc` 的职责口述出来。",
      "盯着中断函数看 5 分钟，再脱稿写一遍。"
    ],
    target: "闭眼写出 `main.c` 的主干，不看提示也不会漏函数。"
  },
  {
    day: 2,
    title: "拿下按键和定时节奏",
    focus: "把 `Key.c` 和 `Timer0` 这条线连起来，知道为什么主循环能稳、按键能稳。",
    modules: ["矩阵按键", "主程序骨架"],
    tasks: [
      "背熟三次拉低扫描顺序：`P44 / P42 / P35`。",
      "默写按下沿、抬起沿两个公式。",
      "口头复述 `1ms 中断 -> 慢速计数 -> 按键减速` 这条逻辑。"
    ],
    target: "按键扫描和边沿判断能完整写出。"
  },
  {
    day: 3,
    title: "吃透数码管和锁存器",
    focus: "这是蓝桥杯里最容易反复用到的显示套路，今天重点背 `Seg + Init + Led`。",
    modules: ["数码管显示", "系统初始化", "LED / 蜂鸣器 / 继电器 / 电机"],
    tasks: [
      "记死 `0x80 / 0xa0 / 0xc0 / 0xe0` 的用途。",
      "默写 `Seg_Disp` 里的三段锁存顺序。",
      "背熟蜂鸣器、继电器、电机三个位掩码。"
    ],
    target: "看到锁存器题目时，口令和顺序能立刻反应出来。"
  },
  {
    day: 4,
    title: "补上串口这条常考线",
    focus: "今天把 `Uart_Init`、串口中断、接收缓冲处理当成一组来背。",
    modules: ["串口", "主程序骨架"],
    tasks: [
      "背 `SCON = 0x50`、`ES = 1`、`EA = 1`。",
      "默写 `putchar` 的发送流程。",
      "区分 `Uart_Rx_Index` 和 `Uart_Recv_Index`。"
    ],
    target: "串口初始化和中断接收不再混变量名。"
  },
  {
    day: 5,
    title: "攻下 RTC 和 I2C",
    focus: "`DS1302` 和 `I2C` 都是固定时序题，今天的目标是背地址、背命令、背转换。",
    modules: ["DS1302 时钟", "I2C / ADC / DAC / EEPROM"],
    tasks: [
      "背熟 DS1302 的写保护、停钟、BCD 转换。",
      "记住 I2C 四件套：起始、发字节、等应答、停止。",
      "把 `0x90/0x91` 和 `0xa0/0xa1` 分清。"
    ],
    target: "RTC 和 I2C 类题目能从时序一路写到上层封装。"
  },
  {
    day: 6,
    title: "收尾单总线和超声波",
    focus: "最后两块外设单独看时会怕，放在一天里集中拿下反而更省脑力。",
    modules: ["DS18B20 单总线", "超声波"],
    tasks: [
      "背熟 `0xcc -> 0x44 -> 0xcc -> 0xbe`。",
      "记住超声波是先发 8 个脉冲，再等回响。",
      "把温度换算和距离换算各默写一遍。"
    ],
    target: "单总线和超声波的命令字、流程、返回值都能说清楚。"
  },
  {
    day: 7,
    title: "整套模板脱稿默写",
    focus: "最后一天不再按模块学，而是模拟比赛状态，把整套模板拆成几段连续默写。",
    modules: ["全模板"],
    tasks: [
      "先默写 `main + Key + Seg + Init + Led`。",
      "再默写 `Uart + DS1302 + I2C + onewire + ultrasound`。",
      "对照网页把错漏单独记进一个小本，晚上再过一遍。"
    ],
    target: "整套模板基本脱稿，考场上只需要按题目微调。"
  }
];

const stateKey = "lanqiao-memory-progress";
const state = loadState();
let activeModuleId = modules[0].id;
let currentFlashIndex = 0;
let currentBlankIndex = 0;
let currentDictationIndex = 0;
let currentDictationFilter = "all";
let dictationTimerSeconds = 0;
let dictationTimerTotal = 0;
let dictationTimerRunning = false;
let dictationTimerInterval = null;

const moduleNav = document.querySelector("#module-nav");
const moduleDetail = document.querySelector("#module-detail");
const routeList = document.querySelector("#route-list");
const mnemonicGrid = document.querySelector("#mnemonic-grid");
const scheduleFocus = document.querySelector("#schedule-focus");
const scheduleGrid = document.querySelector("#schedule-grid");

const moduleCountEl = document.querySelector("#module-count");
const masteredCountEl = document.querySelector("#mastered-count");
const flashScoreEl = document.querySelector("#flash-score");
const blankScoreEl = document.querySelector("#blank-score");
const dictationScoreEl = document.querySelector("#dictation-score");

const flashQuestionEl = document.querySelector("#flash-question");
const flashHintEl = document.querySelector("#flash-hint");
const flashAnswerEl = document.querySelector("#flash-answer");
const showFlashBtn = document.querySelector("#show-flash");
const knowFlashBtn = document.querySelector("#know-flash");
const nextFlashBtn = document.querySelector("#next-flash");

const blankTitleEl = document.querySelector("#blank-title");
const blankHintEl = document.querySelector("#blank-hint");
const blankSnippetEl = document.querySelector("#blank-snippet");
const blankFeedbackEl = document.querySelector("#blank-feedback");
const checkBlankBtn = document.querySelector("#check-blank");
const revealBlankBtn = document.querySelector("#reveal-blank");
const nextBlankBtn = document.querySelector("#next-blank");

const dictationTitleEl = document.querySelector("#dictation-title");
const dictationHintEl = document.querySelector("#dictation-hint");
const dictationFocusEl = document.querySelector("#dictation-focus");
const dictationInputEl = document.querySelector("#dictation-input");
const dictationFeedbackEl = document.querySelector("#dictation-feedback");
const dictationAnswerEl = document.querySelector("#dictation-answer");
const checkDictationBtn = document.querySelector("#check-dictation");
const revealDictationBtn = document.querySelector("#reveal-dictation");
const nextDictationBtn = document.querySelector("#next-dictation");
const dictationModuleFilterEl = document.querySelector("#dictation-module-filter");
const dictationTimerSelectEl = document.querySelector("#dictation-timer-select");
const toggleDictationTimerBtn = document.querySelector("#toggle-dictation-timer");
const dictationTimerStatusEl = document.querySelector("#dictation-timer-status");
const dictationReviewEl = document.querySelector("#dictation-review");

init();

function init() {
  currentDictationFilter = state.dictationFilter || "all";
  renderRoutes();
  renderMnemonics();
  renderStudyPlan();
  renderModuleNav();
  renderModuleDetail(activeModuleId);
  renderDictationModuleOptions();
  randomizeFlash();
  randomizeBlank();
  randomizeDictation();
  renderWrongDictationReview();
  bindEvents();
  renderStats();
}

function bindEvents() {
  showFlashBtn.addEventListener("click", () => {
    flashAnswerEl.hidden = false;
  });

  knowFlashBtn.addEventListener("click", () => {
    const card = flashcards[currentFlashIndex];
    if (!state.flashKnown.includes(card.question)) {
      state.flashKnown.push(card.question);
      saveState();
      renderStats();
    }
    randomizeFlash();
  });

  nextFlashBtn.addEventListener("click", randomizeFlash);
  checkBlankBtn.addEventListener("click", checkBlankExercise);
  revealBlankBtn.addEventListener("click", revealBlankAnswers);
  nextBlankBtn.addEventListener("click", randomizeBlank);
  checkDictationBtn.addEventListener("click", checkDictationExercise);
  revealDictationBtn.addEventListener("click", revealDictationAnswer);
  nextDictationBtn.addEventListener("click", randomizeDictation);
  dictationModuleFilterEl.addEventListener("change", () => {
    currentDictationFilter = dictationModuleFilterEl.value;
    state.dictationFilter = currentDictationFilter;
    saveState();
    randomizeDictation();
    renderWrongDictationReview();
  });
  dictationTimerSelectEl.addEventListener("change", resetDictationTimer);
  toggleDictationTimerBtn.addEventListener("click", toggleDictationTimer);
}

function renderRoutes() {
  routeList.innerHTML = routes.map((item, index) => `
    <article class="route-item">
      <div class="route-step">${index + 1}</div>
      <div>
        <h3>${item.title}</h3>
        <p>${item.desc}</p>
      </div>
    </article>
  `).join("");
}

function renderMnemonics() {
  mnemonicGrid.innerHTML = modules.map((module) => `
    <article>
      <h3>${module.name}</h3>
      <p>${module.mnemonic}</p>
    </article>
  `).join("");
}

function renderDictationModuleOptions() {
  const moduleNames = [...new Set(dictationExercises.map((item) => item.module))];
  dictationModuleFilterEl.innerHTML = [
    `<option value="all">全部模块</option>`,
    ...moduleNames.map((name) => `<option value="${name}">${name}</option>`)
  ].join("");
  dictationModuleFilterEl.value = moduleNames.includes(currentDictationFilter) ? currentDictationFilter : "all";
}

function renderStudyPlan() {
  const nextPending = studyPlan.find((item) => !state.completedDays.includes(item.day));
  scheduleFocus.innerHTML = nextPending
    ? `
      <span class="module-subtitle">今日优先</span>
      <h3>第 ${nextPending.day} 天：${nextPending.title}</h3>
      <p>${nextPending.focus}</p>
    `
    : `
      <span class="module-subtitle">已完成</span>
      <h3>7 天计划已经全部打卡</h3>
      <p>接下来最好的复习方式，就是多刷填空默写和整段脱稿默写。</p>
    `;

  scheduleGrid.innerHTML = studyPlan.map((item) => {
    const done = state.completedDays.includes(item.day);
    return `
      <article class="plan-card ${done ? "done" : ""}">
        <div class="plan-topline">
          <div>
            <span class="day-badge">Day ${item.day}</span>
            <h3>${item.title}</h3>
          </div>
          <button class="plan-check ${done ? "done" : ""}" type="button" data-plan-day="${item.day}">
            ${done ? "已打卡" : "完成今天"}
          </button>
        </div>
        <p>${item.focus}</p>
        <p class="plan-label">今天看这些模块</p>
        <p>${item.modules.join(" / ")}</p>
        <p class="plan-label">训练动作</p>
        <ul class="plan-list">
          ${item.tasks.map((task) => `<li>${task}</li>`).join("")}
        </ul>
        <p class="plan-label">完成标准</p>
        <p>${item.target}</p>
      </article>
    `;
  }).join("");

  scheduleGrid.querySelectorAll("[data-plan-day]").forEach((button) => {
    button.addEventListener("click", () => {
      togglePlanDay(Number(button.dataset.planDay));
    });
  });
}

function renderModuleNav() {
  moduleNav.innerHTML = modules.map((module) => {
    const isActive = module.id === activeModuleId;
    const isMastered = state.masteredModules.includes(module.id);
    return `
      <button class="module-button ${isActive ? "active" : ""} ${isMastered ? "mastered" : ""}" type="button" data-module-id="${module.id}">
        <span class="module-name">${module.name}</span>
        <span class="module-tag">${module.tag}</span>
      </button>
    `;
  }).join("");

  moduleNav.querySelectorAll("[data-module-id]").forEach((button) => {
    button.addEventListener("click", () => {
      activeModuleId = button.dataset.moduleId;
      renderModuleNav();
      renderModuleDetail(activeModuleId);
    });
  });
}

function togglePlanDay(day) {
  const index = state.completedDays.indexOf(day);
  if (index >= 0) {
    state.completedDays.splice(index, 1);
  } else {
    state.completedDays.push(day);
    state.completedDays.sort((a, b) => a - b);
  }
  saveState();
  renderStudyPlan();
}

function renderModuleDetail(moduleId) {
  const module = modules.find((item) => item.id === moduleId);
  const isMastered = state.masteredModules.includes(module.id);

  moduleDetail.innerHTML = `
    <div class="module-header">
      <div>
        <span class="module-subtitle">${module.subtitle}</span>
        <h3>${module.name}</h3>
        <p class="hint">${module.summary}</p>
      </div>
      <button class="mastery-button ${isMastered ? "mastered" : ""}" type="button" id="toggle-mastery">
        ${isMastered ? "这块已掌握" : "标记为会背"}
      </button>
    </div>

    <div class="module-grid">
      <article class="module-copy">
        <h3>记忆主线</h3>
        <p>${module.flow}</p>
      </article>
      <article class="module-copy">
        <h3>容易错的点</h3>
        <ul>${module.pitfalls.map((item) => `<li>${item}</li>`).join("")}</ul>
      </article>
      <article class="module-copy">
        <h3>必须张口就来</h3>
        <ul>${module.remember.map((item) => `<li>${item}</li>`).join("")}</ul>
      </article>
      <article class="module-copy">
        <h3>一句话口诀</h3>
        <p>${module.mnemonic}</p>
      </article>
      <article class="code-wrap">
        <div class="code-title">
          <strong>建议默写版</strong>
          <span>${module.tag}</span>
        </div>
        <div class="code-box">
          <pre>${escapeHtml(module.source)}</pre>
        </div>
      </article>
    </div>
  `;

  document.querySelector("#toggle-mastery").addEventListener("click", () => {
    toggleMastery(module.id);
  });
}

function toggleMastery(moduleId) {
  const index = state.masteredModules.indexOf(moduleId);
  if (index >= 0) {
    state.masteredModules.splice(index, 1);
  } else {
    state.masteredModules.push(moduleId);
  }
  saveState();
  renderModuleNav();
  renderModuleDetail(moduleId);
  renderStats();
}

function randomizeFlash() {
  currentFlashIndex = Math.floor(Math.random() * flashcards.length);
  const card = flashcards[currentFlashIndex];
  flashQuestionEl.textContent = card.question;
  flashHintEl.textContent = card.hint;
  flashAnswerEl.innerHTML = card.answer;
  flashAnswerEl.hidden = true;
}

function randomizeBlank() {
  currentBlankIndex = Math.floor(Math.random() * blankExercises.length);
  const item = blankExercises[currentBlankIndex];
  blankTitleEl.textContent = item.title;
  blankHintEl.textContent = item.hint;
  blankFeedbackEl.textContent = "";
  blankFeedbackEl.className = "feedback";
  blankSnippetEl.innerHTML = buildBlankSnippet(item);
}

function buildBlankSnippet(item) {
  const escaped = escapeHtml(item.template);
  return escaped.replace(/\[\[(\d+)\]\]/g, (_, index) => {
    return `<input class="blank-input" type="text" data-blank-index="${index}" spellcheck="false">`;
  });
}

function checkBlankExercise() {
  const item = blankExercises[currentBlankIndex];
  const inputs = [...blankSnippetEl.querySelectorAll(".blank-input")];
  let correctCount = 0;

  inputs.forEach((input) => {
    const answer = item.answers[Number(input.dataset.blankIndex)];
    const isCorrect = normalize(input.value) === normalize(answer);
    input.classList.remove("correct", "wrong");
    input.classList.add(isCorrect ? "correct" : "wrong");
    if (isCorrect) correctCount++;
  });

  const solved = correctCount === item.answers.length;
  if (solved) {
    blankFeedbackEl.textContent = "这一题全对了，可以继续下一题。";
    blankFeedbackEl.className = "feedback ok";
    if (!state.blankSolved.includes(item.title)) {
      state.blankSolved.push(item.title);
      saveState();
      renderStats();
    }
  } else {
    blankFeedbackEl.textContent = `答对 ${correctCount} / ${item.answers.length}，再把空出来的函数名和常量默写一遍。`;
    blankFeedbackEl.className = "feedback warn";
  }
}

function revealBlankAnswers() {
  const item = blankExercises[currentBlankIndex];
  const inputs = [...blankSnippetEl.querySelectorAll(".blank-input")];
  inputs.forEach((input) => {
    const answer = item.answers[Number(input.dataset.blankIndex)];
    input.value = answer;
    input.classList.remove("wrong");
    input.classList.add("correct");
  });
  blankFeedbackEl.textContent = "标准答案已显示，建议你遮住后再重新默写一次。";
  blankFeedbackEl.className = "feedback warn";
}

function getFilteredDictationExercises() {
  if (currentDictationFilter === "all") return dictationExercises;
  return dictationExercises.filter((item) => item.module === currentDictationFilter);
}

function loadDictationExercise(item) {
  currentDictationIndex = dictationExercises.findIndex((exercise) => exercise.title === item.title);
  dictationTitleEl.textContent = item.title;
  dictationHintEl.textContent = `${item.module} · ${item.hint}`;
  dictationFocusEl.innerHTML = `
    <strong>默写前先想这几个点</strong>
    <ul>${item.checklist.map((point) => `<li>${point}</li>`).join("")}</ul>
  `;
  dictationInputEl.value = "";
  dictationFeedbackEl.textContent = "";
  dictationFeedbackEl.className = "feedback";
  dictationAnswerEl.hidden = true;
  dictationAnswerEl.textContent = item.answer;
  resetDictationTimer();
}

function randomizeDictation() {
  const pool = getFilteredDictationExercises();
  const item = pool[Math.floor(Math.random() * pool.length)] || dictationExercises[0];
  loadDictationExercise(item);
}

function checkDictationExercise() {
  const item = dictationExercises[currentDictationIndex];
  const userText = dictationInputEl.value;
  if (!userText.trim()) {
    dictationFeedbackEl.textContent = "先不要空着，至少把你记得的主干先写出来。";
    dictationFeedbackEl.className = "feedback warn";
    return;
  }

  const expectedTokens = tokenizeCode(item.answer);
  const userTokens = tokenizeCode(userText);
  const matched = longestCommonSubsequenceLength(expectedTokens, userTokens);
  const similarity = expectedTokens.length ? matched / expectedTokens.length : 0;
  const missingPoints = item.mustInclude.filter((point) => !normalize(userText).includes(normalize(point)));

  if (similarity >= 0.72 && missingPoints.length <= 1) {
    dictationFeedbackEl.textContent = `整段结构基本对了，token 相似度 ${Math.round(similarity * 100)}%。这题可以算过。`;
    dictationFeedbackEl.className = "feedback ok";
    removeDictationWrong(item.title);
    if (!state.dictationSolved.includes(item.title)) {
      state.dictationSolved.push(item.title);
      saveState();
      renderStats();
    }
  } else {
    const missingText = missingPoints.length ? ` 还漏了这些关键点：${missingPoints.slice(0, 4).join("、")}` : "";
    dictationFeedbackEl.textContent = `目前 token 相似度 ${Math.round(similarity * 100)}%。先别急着重写，先把顺序和关键函数名对齐。${missingText}`;
    dictationFeedbackEl.className = "feedback warn";
    addDictationWrong(item.title);
  }
  renderWrongDictationReview();
}

function revealDictationAnswer() {
  const item = dictationExercises[currentDictationIndex];
  dictationAnswerEl.textContent = item.answer;
  dictationAnswerEl.hidden = false;
  dictationFeedbackEl.textContent = "标准答案已展开，建议对照一遍后立刻再默写一次。";
  dictationFeedbackEl.className = "feedback warn";
}

function addDictationWrong(title) {
  if (!state.dictationWrong.includes(title)) {
    state.dictationWrong.push(title);
    saveState();
  }
}

function removeDictationWrong(title) {
  const index = state.dictationWrong.indexOf(title);
  if (index >= 0) {
    state.dictationWrong.splice(index, 1);
    saveState();
  }
}

function renderWrongDictationReview() {
  const wrongTitles = state.dictationWrong.filter((title) => {
    const item = dictationExercises.find((exercise) => exercise.title === title);
    if (!item) return false;
    return currentDictationFilter === "all" || item.module === currentDictationFilter;
  });

  if (wrongTitles.length === 0) {
    dictationReviewEl.innerHTML = `
      <h4>错题回放</h4>
      <p>当前筛选下还没有错题。你做错的整段会自动出现在这里，方便回头专门再刷。</p>
    `;
    return;
  }

  dictationReviewEl.innerHTML = `
    <h4>错题回放</h4>
    <p>这里保留你最近做错的整段，建议先回放错题，再去随机新题。</p>
    <div class="review-actions">
      <button class="review-chip" type="button" data-dictation-review="random">随机错题</button>
      ${wrongTitles.map((title) => `<button class="review-chip" type="button" data-dictation-title="${title}">${title}</button>`).join("")}
    </div>
  `;

  const randomWrongBtn = dictationReviewEl.querySelector('[data-dictation-review="random"]');
  if (randomWrongBtn) {
    randomWrongBtn.addEventListener("click", () => {
      const candidates = dictationExercises.filter((item) => wrongTitles.includes(item.title));
      const item = candidates[Math.floor(Math.random() * candidates.length)];
      if (item) loadDictationExercise(item);
    });
  }

  dictationReviewEl.querySelectorAll("[data-dictation-title]").forEach((button) => {
    button.addEventListener("click", () => {
      const item = dictationExercises.find((exercise) => exercise.title === button.dataset.dictationTitle);
      if (item) loadDictationExercise(item);
    });
  });
}

function resetDictationTimer() {
  clearInterval(dictationTimerInterval);
  dictationTimerInterval = null;
  dictationTimerRunning = false;
  dictationTimerTotal = Number(dictationTimerSelectEl.value || 0);
  dictationTimerSeconds = dictationTimerTotal;
  renderDictationTimer();
}

function toggleDictationTimer() {
  if (dictationTimerRunning) {
    clearInterval(dictationTimerInterval);
    dictationTimerInterval = null;
    dictationTimerRunning = false;
    renderDictationTimer();
    return;
  }

  if (dictationTimerTotal === 0) {
    dictationFeedbackEl.textContent = "当前是不限时模式。想练考场节奏的话，先选一个倒计时。";
    dictationFeedbackEl.className = "feedback warn";
    renderDictationTimer();
    return;
  }

  if (dictationTimerSeconds <= 0) {
    dictationTimerSeconds = dictationTimerTotal;
  }

  dictationTimerRunning = true;
  dictationTimerInterval = setInterval(() => {
    dictationTimerSeconds -= 1;
    if (dictationTimerSeconds <= 0) {
      dictationTimerSeconds = 0;
      clearInterval(dictationTimerInterval);
      dictationTimerInterval = null;
      dictationTimerRunning = false;
      dictationFeedbackEl.textContent = "时间到，先提交当前答案，再对照哪里卡住。";
      dictationFeedbackEl.className = "feedback warn";
    }
    renderDictationTimer();
  }, 1000);
  renderDictationTimer();
}

function renderDictationTimer() {
  if (dictationTimerTotal === 0) {
    dictationTimerStatusEl.textContent = "不限时";
    dictationTimerStatusEl.classList.remove("danger");
    toggleDictationTimerBtn.textContent = "开始计时";
    return;
  }

  const minutes = String(Math.floor(dictationTimerSeconds / 60)).padStart(2, "0");
  const seconds = String(dictationTimerSeconds % 60).padStart(2, "0");
  dictationTimerStatusEl.textContent = `${minutes}:${seconds}`;
  if (dictationTimerSeconds <= 60) {
    dictationTimerStatusEl.classList.add("danger");
  } else {
    dictationTimerStatusEl.classList.remove("danger");
  }
  toggleDictationTimerBtn.textContent = dictationTimerRunning ? "暂停计时" : (dictationTimerSeconds === dictationTimerTotal ? "开始计时" : "继续计时");
}

function renderStats() {
  moduleCountEl.textContent = modules.length;
  masteredCountEl.textContent = state.masteredModules.length;
  flashScoreEl.textContent = `${state.flashKnown.length} / ${flashcards.length}`;
  blankScoreEl.textContent = `${state.blankSolved.length} / ${blankExercises.length}`;
  dictationScoreEl.textContent = `${state.dictationSolved.length} / ${dictationExercises.length}`;
}

function loadState() {
  try {
    const raw = localStorage.getItem(stateKey);
    if (!raw) return { masteredModules: [], flashKnown: [], blankSolved: [], dictationSolved: [], dictationWrong: [], dictationFilter: "all", completedDays: [] };
    const parsed = JSON.parse(raw);
    return {
      masteredModules: Array.isArray(parsed.masteredModules) ? parsed.masteredModules : [],
      flashKnown: Array.isArray(parsed.flashKnown) ? parsed.flashKnown : [],
      blankSolved: Array.isArray(parsed.blankSolved) ? parsed.blankSolved : [],
      dictationSolved: Array.isArray(parsed.dictationSolved) ? parsed.dictationSolved : [],
      dictationWrong: Array.isArray(parsed.dictationWrong) ? parsed.dictationWrong : [],
      dictationFilter: typeof parsed.dictationFilter === "string" ? parsed.dictationFilter : "all",
      completedDays: Array.isArray(parsed.completedDays) ? parsed.completedDays : []
    };
  } catch (error) {
    return { masteredModules: [], flashKnown: [], blankSolved: [], dictationSolved: [], dictationWrong: [], dictationFilter: "all", completedDays: [] };
  }
}

function saveState() {
  localStorage.setItem(stateKey, JSON.stringify(state));
}

function normalize(value) {
  return value.trim().replace(/\s+/g, "").toLowerCase();
}

function tokenizeCode(value) {
  return value.match(/0x[0-9a-fA-F]+|[A-Za-z_]\w*|\d+|==|!=|<=|>=|\+\+|--|&&|\|\||<<|>>|->|[{}()[\].,;:+\-*/%&|^~!=<>?]/g) || [];
}

function longestCommonSubsequenceLength(a, b) {
  const dp = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      if (a[i - 1] === b[j - 1]) {
        dp[i][j] = dp[i - 1][j - 1] + 1;
      } else {
        dp[i][j] = Math.max(dp[i - 1][j], dp[i][j - 1]);
      }
    }
  }
  return dp[a.length][b.length];
}

function escapeHtml(value) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}
