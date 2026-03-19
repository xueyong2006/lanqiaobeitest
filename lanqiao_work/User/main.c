#include <STC15F2K60S2.H>
#include <Init.h>
#include <Led.h>
#include <Key.h>
#include <Seg.h>
#include <Uart.h>
#include <ds1302.h>
#include <onewire.h>
#include <iic.h>
#include <ultrasound.h>

#define SEG_BLANK 10
#define SEG_DASH 11
#define SEG_P 12
#define SEG_E 13
#define SEG_DP_MASK 0x80

#define UART_RX_SIZE 64
#define TOKEN_MAX 8
#define TOKEN_LEN 24

#define PAGE_DATA 0
#define PAGE_PARAM 1
#define PAGE_CAL 2

#define DATA_TIME 0
#define DATA_LEVEL 1
#define DATA_VOLUME 2
#define DATA_WEIGHT 3

#define UART_TOKEN_INVALID 0
#define UART_TOKEN_SET 1
#define UART_TOKEN_QUERY 2
#define UART_TOKEN_TIME 3

#define SEG_DP(v) ((v) | SEG_DP_MASK)

typedef struct
{
  float h1;
  float h2;
  unsigned int freq_limit;
  unsigned char shape;
  float r;
  float l;
  float w;
  float h;
} SYSTEM_PARAM;

typedef struct
{
  float temperature;
  int temperature_int;
  float liquid_height;
  float volume;
  unsigned char remain_percent;
  float weight;
  unsigned int frequency;
  unsigned int voltage_mv;
} DATA_STATE;

unsigned char Key_Val, Key_Down, Key_Old, Key_Up;
idata unsigned char Seg_Buf[8] = {SEG_BLANK, SEG_BLANK, SEG_BLANK, SEG_BLANK, SEG_BLANK, SEG_BLANK, SEG_BLANK, SEG_BLANK};
unsigned char Seg_Pos;
idata unsigned char ucLed[8] = {0, 0, 0, 0, 0, 0, 0, 0};
unsigned char gRtc[3] = {23, 59, 50};

idata SYSTEM_PARAM gParam = {1.0f, 0.1f, 2000, 2, 1.0f, 1.0f, 1.0f, 1.0f};
idata DATA_STATE gData = {0.0f, 0, 0.0f, 0.0f, 0, 0.0f, 0, 0};

unsigned char gMainPage = PAGE_DATA;
unsigned char gDataPage = DATA_TIME;
unsigned char gParamIndex;
unsigned char gCalIndex;

idata unsigned char gCalValue[5] = {0, 10, 20, 40, 50};
idata unsigned char gCalEdit[5] = {0, 10, 20, 40, 50};
idata unsigned char gCalBackup[5] = {0, 10, 20, 40, 50};
unsigned char gCalWeight[5] = {0, 5, 10, 15, 20};

volatile unsigned char gFlag10ms;
volatile unsigned char gFlag50ms;
volatile unsigned char gFlag200ms;
volatile unsigned char gFlag1s;
idata volatile unsigned char gUartRxBuf[UART_RX_SIZE];
volatile unsigned char gUartRxLen;
volatile unsigned char gUartIdleMs;
bit gUartFrameReady;
bit gBlink100;
bit gBlink200;
unsigned int gBurstMs;

idata char gFrameBuf[UART_RX_SIZE];
idata char gTokenBuf[TOKEN_LEN];

unsigned char gLastDistanceCm;
bit gDistanceValid;

bit gLevelHighAlarm;
bit gLevelLowAlarm;
bit gFreqValueAlarm;
bit gTrendAlarm;
unsigned char gTrendValue = 2;
idata unsigned int gFreqHistory[5];
unsigned char gFreqCount;

void Timer1Init(void);
void Counter0Init(void);
void Key_Proc(void);
void Data_Proc(void);
void Seg_Proc(void);
void Led_Proc(void);
void Uart_Proc(void);
void Enter_Cal_Page(void);
void Leave_Cal_Page(void);
bit Is_Calibration_Valid(unsigned char *buf);
void Update_Level_Data(void);
void Update_Frequency_Data(void);
void Update_Level_Alarm(void);
void Update_Frequency_Alarm(void);
void Update_Display_Buffer(void);
void Clear_Seg(void);
void Put_Left3_Temp(int value);
void Put_Left3_Uint(unsigned char pos, unsigned int value);
void Put_Right4_1Dec(unsigned char pos, unsigned int value);
void Put_Right4_2Dec(unsigned char pos, unsigned int value);
void Put_Right5_1Dec(unsigned char pos, unsigned int value);
void Put_Right5_Int(unsigned char pos, unsigned int value);
unsigned int Float_To_Scaled(float value, unsigned char decimals);
int Float_To_Int(float value);
float Get_Total_Height(void);
float Get_Total_Volume(void);
float Get_Liquid_Volume(float liquid_height);
float Get_Weight_By_Voltage(unsigned int mv);
unsigned int Counter0_Read_Reset(void);
void Uart_Send_Char(char ch);
void Uart_Send_CodeString(char code *str);
void Uart_Send_RamString(char *str);
void Uart_Send_Uint(unsigned long value);
void Uart_Send_TwoDigits(unsigned char value);
void Uart_Send_Fixed(unsigned int value, unsigned char decimals);
void Send_Exception(unsigned int ex_code, unsigned long value, unsigned char decimals);
char *Skip_Blank(char *p);
bit Parse_Uint(char *str, unsigned int *value);
bit Parse_Fixed1(char *str, unsigned int *value);
bit Parse_TimeString(char *str, unsigned char *hh, unsigned char *mm, unsigned char *ss);
bit Id_Is(char *id, char code *ref);
unsigned char Token_Type(char *token);
char *Next_Token(char *p, char *token, unsigned char *ok);
bit Apply_Set_Token(char *token);
bit Handle_Query_Token(char *token);
bit Handle_Time_Token(char *token);

void Timer1Init(void)
{
  AUXR &= 0xBF;
  TMOD &= 0x0F;
  TMOD |= 0x10;
  TL1 = 0x18;
  TH1 = 0xFC;
  TF1 = 0;
  ET1 = 1;
  TR1 = 1;
  EA = 1;
}

void Counter0Init(void)
{
  AUXR &= 0x7F;
  TMOD &= 0xF0;
  TMOD |= 0x05;
  TH0 = 0x00;
  TL0 = 0x00;
  TF0 = 0;
  TR0 = 1;
}

void Timer1Server() interrupt 3
{
  static unsigned char tick10;
  static unsigned char tick50;
  static unsigned char tick100;
  static unsigned char tick200;
  static unsigned int tick1000;
  unsigned char seg_value;

  TL1 = 0x18;
  TH1 = 0xFC;

  if (++tick10 >= 10)
  {
    tick10 = 0;
    gFlag10ms = 1;
  }
  if (++tick50 >= 50)
  {
    tick50 = 0;
    gFlag50ms = 1;
  }
  if (++tick100 >= 100)
  {
    tick100 = 0;
    gBlink100 = !gBlink100;
  }
  if (++tick200 >= 200)
  {
    tick200 = 0;
    gFlag200ms = 1;
    gBlink200 = !gBlink200;
  }
  if (++tick1000 >= 1000)
  {
    tick1000 = 0;
    gFlag1s = 1;
  }

  if (gUartRxLen != 0)
  {
    if (gUartIdleMs < 255)
      gUartIdleMs++;
    if (gUartIdleMs >= 10)
      gUartFrameReady = 1;
  }

  if (gBurstMs > 0)
    gBurstMs--;

  seg_value = Seg_Buf[Seg_Pos];
  if (seg_value & SEG_DP_MASK)
    Seg_Disp(Seg_Pos, seg_value & (~SEG_DP_MASK), 1);
  else
    Seg_Disp(Seg_Pos, seg_value, 0);

  Seg_Pos++;
  if (Seg_Pos >= 8)
    Seg_Pos = 0;

  Led_Disp(ucLed);
}

void Uart1Server() interrupt 4
{
  unsigned char rxdat;

  if (RI == 1)
  {
    RI = 0;
    rxdat = SBUF;
    if (gUartFrameReady)
    {
      gUartFrameReady = 0;
      gUartRxLen = 0;
    }
    if (gUartRxLen < UART_RX_SIZE - 1)
      gUartRxBuf[gUartRxLen++] = rxdat;
    gUartIdleMs = 0;
  }
}

void Clear_Seg(void)
{
  unsigned char i;

  for (i = 0; i < 8; i++)
    Seg_Buf[i] = SEG_BLANK;
}

void Put_Left3_Temp(int value)
{
  unsigned int abs_value;

  if (value > 125)
    value = 125;
  if (value < -99)
    value = -99;

  if (value < 0)
  {
    abs_value = (unsigned int)(-value);
    Seg_Buf[0] = SEG_DASH;
    Seg_Buf[1] = abs_value / 10;
    Seg_Buf[2] = abs_value % 10;
  }
  else
  {
    abs_value = (unsigned int)value;
    if (abs_value >= 100)
      Seg_Buf[0] = abs_value / 100;
    else
      Seg_Buf[0] = SEG_BLANK;

    if (abs_value >= 10)
      Seg_Buf[1] = (abs_value / 10) % 10;
    else
      Seg_Buf[1] = SEG_BLANK;

    Seg_Buf[2] = abs_value % 10;
  }
}

void Put_Left3_Uint(unsigned char pos, unsigned int value)
{
  if (value > 999)
    value = 999;

  if (value >= 100)
    Seg_Buf[pos] = value / 100;
  else
    Seg_Buf[pos] = SEG_BLANK;

  if (value >= 10)
    Seg_Buf[pos + 1] = (value / 10) % 10;
  else
    Seg_Buf[pos + 1] = SEG_BLANK;

  Seg_Buf[pos + 2] = value % 10;
}

void Put_Right4_1Dec(unsigned char pos, unsigned int value)
{
  unsigned int int_part;

  int_part = value / 10;
  if (int_part >= 100)
    Seg_Buf[pos] = int_part / 100;
  else
    Seg_Buf[pos] = SEG_BLANK;

  if (int_part >= 10)
    Seg_Buf[pos + 1] = (int_part / 10) % 10;
  else
    Seg_Buf[pos + 1] = SEG_BLANK;

  Seg_Buf[pos + 2] = SEG_DP(int_part % 10);
  Seg_Buf[pos + 3] = value % 10;
}

void Put_Right4_2Dec(unsigned char pos, unsigned int value)
{
  unsigned int int_part;

  int_part = value / 100;
  if (int_part >= 10)
    Seg_Buf[pos] = int_part / 10;
  else
    Seg_Buf[pos] = SEG_BLANK;

  Seg_Buf[pos + 1] = SEG_DP(int_part % 10);
  Seg_Buf[pos + 2] = (value / 10) % 10;
  Seg_Buf[pos + 3] = value % 10;
}

void Put_Right5_1Dec(unsigned char pos, unsigned int value)
{
  unsigned int int_part;

  int_part = value / 10;

  if (int_part >= 1000)
    Seg_Buf[pos] = int_part / 1000;
  else
    Seg_Buf[pos] = SEG_BLANK;

  if (int_part >= 100)
    Seg_Buf[pos + 1] = (int_part / 100) % 10;
  else
    Seg_Buf[pos + 1] = SEG_BLANK;

  if (int_part >= 10)
    Seg_Buf[pos + 2] = (int_part / 10) % 10;
  else
    Seg_Buf[pos + 2] = SEG_BLANK;

  Seg_Buf[pos + 3] = SEG_DP(int_part % 10);
  Seg_Buf[pos + 4] = value % 10;
}

void Put_Right5_Int(unsigned char pos, unsigned int value)
{
  if (value > 99999)
    value = 99999;

  if (value >= 10000)
    Seg_Buf[pos] = value / 10000;
  else
    Seg_Buf[pos] = SEG_BLANK;

  if (value >= 1000)
    Seg_Buf[pos + 1] = (value / 1000) % 10;
  else
    Seg_Buf[pos + 1] = SEG_BLANK;

  if (value >= 100)
    Seg_Buf[pos + 2] = (value / 100) % 10;
  else
    Seg_Buf[pos + 2] = SEG_BLANK;

  if (value >= 10)
    Seg_Buf[pos + 3] = (value / 10) % 10;
  else
    Seg_Buf[pos + 3] = SEG_BLANK;

  Seg_Buf[pos + 4] = value % 10;
}

unsigned int Float_To_Scaled(float value, unsigned char decimals)
{
  float factor;
  unsigned char i;

  if (value <= 0.0f)
    return 0;

  factor = 1.0f;
  for (i = 0; i < decimals; i++)
    factor *= 10.0f;

  return (unsigned int)(value * factor + 0.5f);
}

int Float_To_Int(float value)
{
  if (value >= 0.0f)
    return (int)(value + 0.5f);
  return (int)(value - 0.5f);
}

float Get_Total_Height(void)
{
  if (gParam.shape == 0)
    return gParam.r * 2.0f;
  return gParam.h;
}

float Get_Total_Volume(void)
{
  if (gParam.shape == 0)
    return 4.0f * 3.14f * gParam.r * gParam.r * gParam.r / 3.0f;
  if (gParam.shape == 1)
    return 3.14f * gParam.r * gParam.r * gParam.h;
  return gParam.l * gParam.w * gParam.h;
}

float Get_Liquid_Volume(float liquid_height)
{
  float r;

  if (liquid_height <= 0.0f)
    return 0.0f;

  if (gParam.shape == 0)
  {
    r = gParam.r;
    if (liquid_height > 2.0f * r)
      liquid_height = 2.0f * r;
    return 3.14f * liquid_height * liquid_height * (r - liquid_height / 3.0f);
  }

  if (gParam.shape == 1)
  {
    if (liquid_height > gParam.h)
      liquid_height = gParam.h;
    return 3.14f * gParam.r * gParam.r * liquid_height;
  }

  if (liquid_height > gParam.h)
    liquid_height = gParam.h;
  return gParam.l * gParam.w * liquid_height;
}

float Get_Weight_By_Voltage(unsigned int mv)
{
  unsigned char i;
  unsigned int left_mv;
  unsigned int right_mv;
  float left_weight;
  float right_weight;

  if (mv <= (unsigned int)gCalValue[0] * 100U)
    return 0.0f;
  if (mv >= (unsigned int)gCalValue[4] * 100U)
    return 20.0f;

  for (i = 0; i < 4; i++)
  {
    left_mv = (unsigned int)gCalValue[i] * 100U;
    right_mv = (unsigned int)gCalValue[i + 1] * 100U;
    if ((mv >= left_mv) && (mv <= right_mv) && (right_mv > left_mv))
    {
      left_weight = gCalWeight[i];
      right_weight = gCalWeight[i + 1];
      return left_weight + (right_weight - left_weight) * (float)(mv - left_mv) / (float)(right_mv - left_mv);
    }
  }

  return 20.0f;
}

unsigned int Counter0_Read_Reset(void)
{
  unsigned int value;

  TR0 = 0;
  value = ((unsigned int)TH0 << 8) | TL0;
  TH0 = 0;
  TL0 = 0;
  TF0 = 0;
  TR0 = 1;
  return value;
}

void Update_Level_Data(void)
{
  unsigned char distance_cm;
  unsigned char adc_value;
  float speed_ratio;
  float distance_m;
  float total_height;
  float total_volume;
  float remain;
  unsigned long raw_mv;
  float correction;
  long corrected_mv;

  gData.temperature = rd_temperature();
  gData.temperature_int = Float_To_Int(gData.temperature);
  total_height = Get_Total_Height();

  distance_cm = Ut_Wave_Data();
  if (distance_cm != 0)
  {
    gLastDistanceCm = distance_cm;
    gDistanceValid = 1;
  }
  else if (gDistanceValid)
  {
    distance_cm = gLastDistanceCm;
  }
  else
  {
    distance_cm = (unsigned char)(total_height * 100.0f + 0.5f);
  }

  speed_ratio = (330.0f + 0.6f * gData.temperature) / 340.0f;
  distance_m = (float)distance_cm * speed_ratio / 100.0f;
  if (distance_m > total_height)
    distance_m = total_height;

  gData.liquid_height = total_height - distance_m;
  if (gData.liquid_height < 0.0f)
    gData.liquid_height = 0.0f;

  gData.volume = Get_Liquid_Volume(gData.liquid_height);
  total_volume = Get_Total_Volume();
  if (total_volume > 0.0f)
  {
    remain = (total_volume - gData.volume) * 100.0f / total_volume;
    if (remain < 0.0f)
      remain = 0.0f;
    if (remain > 100.0f)
      remain = 100.0f;
    gData.remain_percent = (unsigned char)(remain + 0.5f);
  }
  else
  {
    gData.remain_percent = 0;
  }

  Ad_Read(0x42);
  adc_value = Ad_Read(0x42);
  raw_mv = (unsigned long)adc_value * 5000UL / 255UL;
  correction = 0.04f * gData.temperature * gData.temperature - 10.0f * gData.temperature + 225.0f;
  if (correction >= 0.0f)
    corrected_mv = (long)raw_mv + (long)(correction + 0.5f);
  else
    corrected_mv = (long)raw_mv + (long)(correction - 0.5f);

  if (corrected_mv < 0)
    corrected_mv = 0;

  gData.voltage_mv = (unsigned int)corrected_mv;
  gData.weight = Get_Weight_By_Voltage(gData.voltage_mv);
}

void Update_Level_Alarm(void)
{
  bit old_high;
  bit old_low;

  old_high = gLevelHighAlarm;
  old_low = gLevelLowAlarm;

  gLevelHighAlarm = (gData.liquid_height > gParam.h1);
  gLevelLowAlarm = (gData.liquid_height < gParam.h2);

  if (gLevelHighAlarm && (!old_high))
    Send_Exception(500, Float_To_Scaled(gData.liquid_height, 2), 2);
  if (gLevelLowAlarm && (!old_low))
    Send_Exception(501, Float_To_Scaled(gData.liquid_height, 2), 2);
}

void Update_Frequency_Alarm(void)
{
  bit old_value_alarm;
  bit old_trend_alarm;
  unsigned char old_trend_value;
  unsigned char i;
  bit rising;
  bit falling;
  unsigned int delta;

  old_value_alarm = gFreqValueAlarm;
  old_trend_alarm = gTrendAlarm;
  old_trend_value = gTrendValue;

  gFreqValueAlarm = (gData.frequency > gParam.freq_limit);
  if (gFreqValueAlarm && (!old_value_alarm))
    Send_Exception(502, gData.frequency, 0);

  if (gFreqCount < 5)
  {
    gFreqHistory[gFreqCount++] = gData.frequency;
  }
  else
  {
    for (i = 0; i < 4; i++)
      gFreqHistory[i] = gFreqHistory[i + 1];
    gFreqHistory[4] = gData.frequency;
  }

  gTrendAlarm = 0;
  gTrendValue = 2;
  if (gFreqCount >= 5)
  {
    rising = 1;
    falling = 1;
    for (i = 1; i < 5; i++)
    {
      if (gFreqHistory[i] <= gFreqHistory[i - 1])
        rising = 0;
      if (gFreqHistory[i] >= gFreqHistory[i - 1])
        falling = 0;
    }
    if (rising)
    {
      gTrendAlarm = 1;
      gTrendValue = 1;
    }
    else if (falling)
    {
      gTrendAlarm = 1;
      gTrendValue = 0;
    }
  }

  if (gTrendAlarm)
  {
    if ((!old_trend_alarm) || (old_trend_value != gTrendValue))
      Send_Exception(503, gTrendValue, 0);
  }

  if (gFreqCount >= 3)
  {
    if (gFreqHistory[gFreqCount - 1] >= gFreqHistory[gFreqCount - 3])
      delta = gFreqHistory[gFreqCount - 1] - gFreqHistory[gFreqCount - 3];
    else
      delta = gFreqHistory[gFreqCount - 3] - gFreqHistory[gFreqCount - 1];

    if (delta > 1000)
    {
      gBurstMs = 3000;
      Send_Exception(504, delta, 0);
    }
  }
}

void Update_Frequency_Data(void)
{
  gData.frequency = Counter0_Read_Reset();
  Update_Frequency_Alarm();
}

void Enter_Cal_Page(void)
{
  unsigned char i;

  for (i = 0; i < 5; i++)
  {
    gCalBackup[i] = gCalValue[i];
    gCalEdit[i] = gCalValue[i];
  }
  gCalIndex = 0;
}

bit Is_Calibration_Valid(unsigned char *buf)
{
  unsigned char i;

  for (i = 0; i < 5; i++)
  {
    if (buf[i] > 50)
      return 0;
  }
  for (i = 0; i < 4; i++)
  {
    if (buf[i] >= buf[i + 1])
      return 0;
  }
  return 1;
}

void Leave_Cal_Page(void)
{
  unsigned char i;

  if (Is_Calibration_Valid(gCalEdit))
  {
    for (i = 0; i < 5; i++)
      gCalValue[i] = gCalEdit[i];
  }
  else
  {
    for (i = 0; i < 5; i++)
      gCalEdit[i] = gCalBackup[i];
  }
}

void Key_Proc(void)
{
  unsigned char next_page;

  if (!gFlag10ms)
    return;
  gFlag10ms = 0;

  Key_Val = Key_Read();
  Key_Down = Key_Val & (Key_Old ^ Key_Val);
  Key_Up = ~Key_Val & (Key_Old ^ Key_Val);
  Key_Old = Key_Val;

  if (Key_Down == 4)
  {
    if (gMainPage == PAGE_CAL)
      Leave_Cal_Page();

    next_page = gMainPage + 1;
    if (next_page > PAGE_CAL)
      next_page = PAGE_DATA;
    gMainPage = next_page;

    if (gMainPage == PAGE_DATA)
      gDataPage = DATA_TIME;
    else if (gMainPage == PAGE_PARAM)
      gParamIndex = 0;
    else
      Enter_Cal_Page();
  }
  else if (Key_Down == 5)
  {
    if (gMainPage == PAGE_DATA)
    {
      gDataPage++;
      if (gDataPage > DATA_WEIGHT)
        gDataPage = DATA_TIME;
    }
    else if (gMainPage == PAGE_PARAM)
    {
      gParamIndex++;
      if (gParamIndex >= 8)
        gParamIndex = 0;
    }
    else
    {
      gCalIndex++;
      if (gCalIndex >= 5)
        gCalIndex = 0;
    }
  }
  else if ((Key_Down == 8) && (gMainPage == PAGE_CAL))
  {
    if (gCalEdit[gCalIndex] < 50)
      gCalEdit[gCalIndex] = gCalEdit[gCalIndex] + 1;
  }
  else if ((Key_Down == 9) && (gMainPage == PAGE_CAL))
  {
    if (gCalEdit[gCalIndex] > 0)
      gCalEdit[gCalIndex] = gCalEdit[gCalIndex] - 1;
  }
}

void Data_Proc(void)
{
  if (gFlag200ms)
  {
    gFlag200ms = 0;
    Read_Rtc(gRtc);
    Update_Level_Data();
    Update_Level_Alarm();
  }

  if (gFlag1s)
  {
    gFlag1s = 0;
    Read_Rtc(gRtc);
    Update_Frequency_Data();
  }
}

void Update_Display_Buffer(void)
{
  unsigned int scaled;

  Clear_Seg();

  if (gMainPage == PAGE_DATA)
  {
    if (gDataPage == DATA_TIME)
    {
      Seg_Buf[0] = gRtc[0] / 10;
      Seg_Buf[1] = gRtc[0] % 10;
      Seg_Buf[2] = SEG_DASH;
      Seg_Buf[3] = gRtc[1] / 10;
      Seg_Buf[4] = gRtc[1] % 10;
      Seg_Buf[5] = SEG_DASH;
      Seg_Buf[6] = gRtc[2] / 10;
      Seg_Buf[7] = gRtc[2] % 10;
    }
    else if (gDataPage == DATA_LEVEL)
    {
      Put_Left3_Temp(gData.temperature_int);
      Seg_Buf[3] = SEG_DASH;
      scaled = Float_To_Scaled(gData.liquid_height, 2);
      Put_Right4_2Dec(4, scaled);
    }
    else if (gDataPage == DATA_VOLUME)
    {
      Put_Left3_Uint(0, gData.remain_percent);
      Seg_Buf[3] = SEG_DASH;
      scaled = Float_To_Scaled(gData.volume, 1);
      Put_Right4_1Dec(4, scaled);
    }
    else
    {
      Put_Left3_Temp(gData.temperature_int);
      Seg_Buf[3] = SEG_DASH;
      scaled = Float_To_Scaled(gData.weight, 1);
      Put_Right4_1Dec(4, scaled);
    }
    return;
  }

  if (gMainPage == PAGE_PARAM)
  {
    Seg_Buf[0] = SEG_P;
    Seg_Buf[1] = gParamIndex + 1;
    Seg_Buf[2] = SEG_DASH;
    if (gParamIndex == 0)
      Put_Right5_1Dec(3, Float_To_Scaled(gParam.h1, 1));
    else if (gParamIndex == 1)
      Put_Right5_1Dec(3, Float_To_Scaled(gParam.h2, 1));
    else if (gParamIndex == 2)
      Put_Right5_Int(3, gParam.freq_limit);
    else if (gParamIndex == 3)
      Put_Right5_Int(3, gParam.shape);
    else if (gParamIndex == 4)
      Put_Right5_1Dec(3, Float_To_Scaled(gParam.r, 1));
    else if (gParamIndex == 5)
      Put_Right5_1Dec(3, Float_To_Scaled(gParam.l, 1));
    else if (gParamIndex == 6)
      Put_Right5_1Dec(3, Float_To_Scaled(gParam.w, 1));
    else
      Put_Right5_1Dec(3, Float_To_Scaled(gParam.h, 1));
    return;
  }

  Seg_Buf[0] = SEG_E;
  Seg_Buf[1] = gCalWeight[gCalIndex] / 10;
  Seg_Buf[2] = gCalWeight[gCalIndex] % 10;
  Put_Right4_1Dec(4, gCalEdit[gCalIndex]);
}

void Seg_Proc(void)
{
  if (!gFlag50ms)
    return;
  gFlag50ms = 0;
  Update_Display_Buffer();
}

void Led_Proc(void)
{
  unsigned char i;
  bit relay_on;

  for (i = 0; i < 8; i++)
    ucLed[i] = 0;

  if (gMainPage == PAGE_DATA)
  {
    if (gDataPage == DATA_TIME)
      ucLed[0] = 1;
    else if (gDataPage == DATA_LEVEL)
      ucLed[1] = 1;
    else if (gDataPage == DATA_VOLUME)
      ucLed[2] = 1;
    else
      ucLed[3] = 1;
  }

  if (gLevelHighAlarm || gLevelLowAlarm)
    ucLed[4] = 1;
  if (gFreqValueAlarm)
    ucLed[5] = 1;
  if (gTrendAlarm && gBlink100)
    ucLed[6] = 1;
  if ((gBurstMs > 0) && gBlink200)
    ucLed[7] = 1;

  relay_on = gLevelHighAlarm || gLevelLowAlarm || gFreqValueAlarm || gTrendAlarm || (gBurstMs > 0);
  Relay(relay_on);
  Beep(0);
  MOTOR(0);
}

void Uart_Send_Char(char ch)
{
  SBUF = ch;
  while (TI == 0)
    ;
  TI = 0;
}

void Uart_Send_CodeString(char code *str)
{
  while (*str)
    Uart_Send_Char(*str++);
}

void Uart_Send_RamString(char *str)
{
  while (*str)
    Uart_Send_Char(*str++);
}

void Uart_Send_Uint(unsigned long value)
{
  char buf[10];
  unsigned char len;

  len = 0;
  if (value == 0)
  {
    Uart_Send_Char('0');
    return;
  }

  while (value > 0)
  {
    buf[len++] = (char)(value % 10UL) + '0';
    value /= 10UL;
  }

  while (len > 0)
    Uart_Send_Char(buf[--len]);
}

void Uart_Send_TwoDigits(unsigned char value)
{
  Uart_Send_Char((value / 10) + '0');
  Uart_Send_Char((value % 10) + '0');
}

void Uart_Send_Fixed(unsigned int value, unsigned char decimals)
{
  unsigned long factor;
  unsigned char i;
  unsigned int integer_part;
  unsigned int frac_part;
  unsigned int div;

  factor = 1;
  for (i = 0; i < decimals; i++)
    factor *= 10UL;

  integer_part = (unsigned int)(value / factor);
  frac_part = (unsigned int)(value % factor);

  Uart_Send_Uint(integer_part);
  if (decimals == 0)
    return;

  Uart_Send_Char('.');
  div = (unsigned int)(factor / 10UL);
  while (div > 0)
  {
    Uart_Send_Char((frac_part / div) % 10 + '0');
    div /= 10;
  }
}

void Send_Exception(unsigned int ex_code, unsigned long value, unsigned char decimals)
{
  Read_Rtc(gRtc);
  Uart_Send_Char('[');
  Uart_Send_Uint(ex_code);
  Uart_Send_Char(',');
  Uart_Send_TwoDigits(gRtc[0]);
  Uart_Send_TwoDigits(gRtc[1]);
  Uart_Send_TwoDigits(gRtc[2]);
  Uart_Send_Char(',');
  if (decimals == 0)
    Uart_Send_Uint(value);
  else
    Uart_Send_Fixed((unsigned int)value, decimals);
  Uart_Send_CodeString("]\r\n");
}

char *Skip_Blank(char *p)
{
  while ((*p == ' ') || (*p == '\r') || (*p == '\n') || (*p == '\t'))
    p++;
  return p;
}

bit Parse_Uint(char *str, unsigned int *value)
{
  unsigned long result;

  result = 0;
  if (*str == 0)
    return 0;
  while (*str)
  {
    if ((*str < '0') || (*str > '9'))
      return 0;
    result = result * 10UL + (unsigned long)(*str - '0');
    if (result > 65535UL)
      return 0;
    str++;
  }
  *value = (unsigned int)result;
  return 1;
}

bit Parse_Fixed1(char *str, unsigned int *value)
{
  unsigned int integer_part;

  integer_part = 0;
  if (*str == 0)
    return 0;

  while ((*str >= '0') && (*str <= '9'))
  {
    integer_part = integer_part * 10 + (unsigned int)(*str - '0');
    str++;
  }

  if (*str == 0)
  {
    *value = integer_part * 10;
    return 1;
  }

  if (*str != '.')
    return 0;
  str++;
  if ((*str < '0') || (*str > '9'))
    return 0;

  *value = integer_part * 10 + (unsigned int)(*str - '0');
  str++;
  if (*str != 0)
    return 0;
  return 1;
}

bit Parse_TimeString(char *str, unsigned char *hh, unsigned char *mm, unsigned char *ss)
{
  unsigned char len;

  len = 0;
  while (str[len] != 0)
    len++;
  if (len != 6)
    return 0;

  if ((!((str[0] >= '0') && (str[0] <= '9'))) ||
      (!((str[1] >= '0') && (str[1] <= '9'))) ||
      (!((str[2] >= '0') && (str[2] <= '9'))) ||
      (!((str[3] >= '0') && (str[3] <= '9'))) ||
      (!((str[4] >= '0') && (str[4] <= '9'))) ||
      (!((str[5] >= '0') && (str[5] <= '9'))))
    return 0;

  *hh = (str[0] - '0') * 10 + (str[1] - '0');
  *mm = (str[2] - '0') * 10 + (str[3] - '0');
  *ss = (str[4] - '0') * 10 + (str[5] - '0');

  if ((*hh > 23) || (*mm > 59) || (*ss > 59))
    return 0;
  return 1;
}

bit Id_Is(char *id, char code *ref)
{
  while ((*id != 0) || (*ref != 0))
  {
    if (*id != *ref)
      return 0;
    id++;
    ref++;
  }
  return 1;
}

unsigned char Token_Type(char *token)
{
  char *p;

  if ((token[0] == 'T') && (token[1] == ':'))
    return UART_TOKEN_TIME;

  p = token;
  while ((*p != 0) && (*p != ','))
    p++;
  if (*p != ',')
    return UART_TOKEN_INVALID;

  if ((p[1] == '?') && (p[2] == 0))
    return UART_TOKEN_QUERY;
  return UART_TOKEN_SET;
}

char *Next_Token(char *p, char *token, unsigned char *ok)
{
  unsigned char len;

  p = Skip_Blank(p);
  if (*p == 0)
  {
    *ok = 0;
    return p;
  }
  if (*p != '(')
  {
    *ok = 0;
    return p;
  }

  p++;
  len = 0;
  while ((*p != 0) && (*p != ')'))
  {
    if (len >= TOKEN_LEN - 1)
    {
      *ok = 0;
      return p;
    }
    token[len++] = *p++;
  }
  if (*p != ')')
  {
    *ok = 0;
    return p;
  }

  token[len] = 0;
  *ok = 1;
  p++;
  return Skip_Blank(p);
}

bit Apply_Set_Token(char *token)
{
  char *value_str;
  unsigned int value;

  value_str = token;
  while ((*value_str != 0) && (*value_str != ','))
    value_str++;
  if (*value_str != ',')
    return 0;
  *value_str = 0;
  value_str++;

  if (Id_Is(token, "H1"))
  {
    if (!Parse_Fixed1(value_str, &value))
      return 0;
    gParam.h1 = (float)value / 10.0f;
    return 1;
  }
  if (Id_Is(token, "H2"))
  {
    if (!Parse_Fixed1(value_str, &value))
      return 0;
    gParam.h2 = (float)value / 10.0f;
    return 1;
  }
  if (Id_Is(token, "F"))
  {
    if (!Parse_Uint(value_str, &value))
      return 0;
    gParam.freq_limit = value;
    return 1;
  }
  if (Id_Is(token, "S"))
  {
    if (!Parse_Uint(value_str, &value))
      return 0;
    if (value > 2)
      return 0;
    gParam.shape = (unsigned char)value;
    return 1;
  }
  if (Id_Is(token, "r"))
  {
    if (!Parse_Fixed1(value_str, &value))
      return 0;
    gParam.r = (float)value / 10.0f;
    return 1;
  }
  if (Id_Is(token, "L"))
  {
    if (!Parse_Fixed1(value_str, &value))
      return 0;
    gParam.l = (float)value / 10.0f;
    return 1;
  }
  if (Id_Is(token, "W"))
  {
    if (!Parse_Fixed1(value_str, &value))
      return 0;
    gParam.w = (float)value / 10.0f;
    return 1;
  }
  if (Id_Is(token, "H"))
  {
    if (!Parse_Fixed1(value_str, &value))
      return 0;
    gParam.h = (float)value / 10.0f;
    return 1;
  }

  return 0;
}

bit Handle_Query_Token(char *token)
{
  char *value_str;

  value_str = token;
  while ((*value_str != 0) && (*value_str != ','))
    value_str++;
  if (*value_str != ',')
    return 0;
  *value_str = 0;
  value_str++;
  if ((value_str[0] != '?') || (value_str[1] != 0))
    return 0;

  Uart_Send_Char('(');
  Uart_Send_RamString(token);
  Uart_Send_Char(',');

  if (Id_Is(token, "H1"))
    Uart_Send_Fixed(Float_To_Scaled(gParam.h1, 1), 1);
  else if (Id_Is(token, "H2"))
    Uart_Send_Fixed(Float_To_Scaled(gParam.h2, 1), 1);
  else if (Id_Is(token, "F"))
    Uart_Send_Uint(gParam.freq_limit);
  else if (Id_Is(token, "S"))
    Uart_Send_Uint(gParam.shape);
  else if (Id_Is(token, "r"))
    Uart_Send_Fixed(Float_To_Scaled(gParam.r, 1), 1);
  else if (Id_Is(token, "L"))
    Uart_Send_Fixed(Float_To_Scaled(gParam.l, 1), 1);
  else if (Id_Is(token, "W"))
    Uart_Send_Fixed(Float_To_Scaled(gParam.w, 1), 1);
  else if (Id_Is(token, "H"))
    Uart_Send_Fixed(Float_To_Scaled(gParam.h, 1), 1);
  else
    return 0;

  Uart_Send_CodeString(")\r\n");
  return 1;
}

bit Handle_Time_Token(char *token)
{
  unsigned char hh;
  unsigned char mm;
  unsigned char ss;

  if (!Parse_TimeString(token + 2, &hh, &mm, &ss))
    return 0;

  gRtc[0] = hh;
  gRtc[1] = mm;
  gRtc[2] = ss;
  Set_Rtc(gRtc);
  return 1;
}

void Uart_Proc(void)
{
  unsigned char len;
  unsigned char i;
  unsigned char type;
  unsigned char valid_count;
  unsigned char invalid_count;
  unsigned char ok;
  char *p;

  if (!gUartFrameReady)
    return;

  EA = 0;
  len = gUartRxLen;
  for (i = 0; i < len; i++)
    gFrameBuf[i] = gUartRxBuf[i];
  gFrameBuf[len] = 0;
  gUartRxLen = 0;
  gUartIdleMs = 0;
  gUartFrameReady = 0;
  EA = 1;

  p = Next_Token(gFrameBuf, gTokenBuf, &ok);
  if (!ok)
  {
    Uart_Send_CodeString("ERROR\r\n");
    return;
  }

  type = Token_Type(gTokenBuf);
  if (type == UART_TOKEN_INVALID)
  {
    Uart_Send_CodeString("ERROR\r\n");
    return;
  }

  if (type == UART_TOKEN_TIME)
  {
    p = Skip_Blank(p);
    if ((*p == 0) && Handle_Time_Token(gTokenBuf))
      Uart_Send_CodeString("OK\r\n");
    else
      Uart_Send_CodeString("ERROR\r\n");
    return;
  }

  if (type == UART_TOKEN_QUERY)
  {
    p = Skip_Blank(p);
    if ((*p == 0) && Handle_Query_Token(gTokenBuf))
      return;
    Uart_Send_CodeString("ERROR\r\n");
    return;
  }

  valid_count = 0;
  invalid_count = 0;
  if (Apply_Set_Token(gTokenBuf))
    valid_count++;
  else
    invalid_count++;

  while (*p)
  {
    p = Next_Token(p, gTokenBuf, &ok);
    if (!ok)
    {
      invalid_count++;
      break;
    }
    if (Token_Type(gTokenBuf) != type)
    {
      invalid_count++;
      break;
    }
    if (Apply_Set_Token(gTokenBuf))
      valid_count++;
    else
      invalid_count++;
  }

  if ((valid_count > 0) && (invalid_count == 0))
    Uart_Send_CodeString("OK\r\n");
  else if ((valid_count > 0) && (invalid_count > 0))
    Uart_Send_CodeString("WARN\r\n");
  else
    Uart_Send_CodeString("ERROR\r\n");
}

void main(void)
{
  System_Init();
  Uart_Init();
  Timer1Init();
  Counter0Init();
  Set_Rtc(gRtc);
  Enter_Cal_Page();
  gMainPage = PAGE_DATA;
  gDataPage = DATA_TIME;
  Read_Rtc(gRtc);
  Update_Display_Buffer();
  Beep(0);
  Relay(0);
  MOTOR(0);
  Led_Proc();

  while (1)
  {
    Key_Proc();
    Data_Proc();
    Seg_Proc();
    Led_Proc();
    Uart_Proc();
  }
}







