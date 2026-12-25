import { buildPaymentSpeechText, numberToVietnameseWords } from './vietnamese-number';

describe('numberToVietnameseWords', () => {
  const cases: Array<[number, string]> = [
    [0, 'không'],
    [5, 'năm'],
    [10, 'mười'],
    [11, 'mười một'],
    [15, 'mười lăm'],
    [21, 'hai mươi mốt'],
    [25, 'hai mươi lăm'],
    [100, 'một trăm'],
    [105, 'một trăm lẻ năm'],
    [115, 'một trăm mười lăm'],
    [1000, 'một nghìn'],
    [1005, 'một nghìn không trăm lẻ năm'],
    [15000, 'mười lăm nghìn'],
    [150000, 'một trăm năm mươi nghìn'],
    [1250000, 'một triệu hai trăm năm mươi nghìn'],
    [10000000, 'mười triệu'],
    [1000000000, 'một tỷ'],
    [2005000000, 'hai tỷ không trăm lẻ năm triệu'],
  ];

  test.each(cases)('converts %d -> "%s"', (input, expected) => {
    expect(numberToVietnameseWords(input)).toBe(expected);
  });

  it('builds payment speech text in Vietnamese', () => {
    expect(buildPaymentSpeechText(150000)).toBe('Đã nhận một trăm năm mươi nghìn đồng');
    expect(buildPaymentSpeechText(50000)).toBe('Đã nhận năm mươi nghìn đồng');
  });
});
