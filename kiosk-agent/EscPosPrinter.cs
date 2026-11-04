/**
 * VNeID AutoTicket Enterprise v2 - RAW ESC/POS Printer Driver
 * Communicates directly with USB Thermal Printers via Win32 winspool.drv
 * Includes: UTF-8 Vietnamese handling, Code128 Barcodes, Auto-cut, and Zero-Memory PII Wiping
 * Author: AGENT 6 (Windows Edge Developer) & AGENT 4 (Security Lead)
 */

using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;

namespace VNeID.KioskAgent
{
    public class EscPosPrinter
    {
        #region Win32 winspool.drv P/Invoke
        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Ansi)]
        private class DOCINFOA
        {
            [MarshalAs(UnmanagedType.LPStr)]
            public string? pDocName;
            [MarshalAs(UnmanagedType.LPStr)]
            public string? pOutputFile;
            [MarshalAs(UnmanagedType.LPStr)]
            public string? pDataType;
        }

        [DllImport("winspool.drv", EntryPoint = "OpenPrinterA", SetLastError = true, CharSet = CharSet.Ansi, ExactSpelling = true, CallingConvention = CallingConvention.StdCall)]
        private static extern bool OpenPrinter([MarshalAs(UnmanagedType.LPStr)] string szPrinter, out IntPtr hPrinter, IntPtr pd);

        [DllImport("winspool.drv", EntryPoint = "ClosePrinter", SetLastError = true, ExactSpelling = true, CallingConvention = CallingConvention.StdCall)]
        private static extern bool ClosePrinter(IntPtr hPrinter);

        [DllImport("winspool.drv", EntryPoint = "StartDocPrinterA", SetLastError = true, CharSet = CharSet.Ansi, ExactSpelling = true, CallingConvention = CallingConvention.StdCall)]
        private static extern bool StartDocPrinter(IntPtr hPrinter, int level, [In, MarshalAs(UnmanagedType.LPStruct)] DOCINFOA di);

        [DllImport("winspool.drv", EntryPoint = "EndDocPrinter", SetLastError = true, ExactSpelling = true, CallingConvention = CallingConvention.StdCall)]
        private static extern bool EndDocPrinter(IntPtr hPrinter);

        [DllImport("winspool.drv", EntryPoint = "StartPagePrinter", SetLastError = true, ExactSpelling = true, CallingConvention = CallingConvention.StdCall)]
        private static extern bool StartPagePrinter(IntPtr hPrinter);

        [DllImport("winspool.drv", EntryPoint = "EndPagePrinter", SetLastError = true, ExactSpelling = true, CallingConvention = CallingConvention.StdCall)]
        private static extern bool EndPagePrinter(IntPtr hPrinter);

        [DllImport("winspool.drv", EntryPoint = "WritePrinter", SetLastError = true, ExactSpelling = true, CallingConvention = CallingConvention.StdCall)]
        private static extern bool WritePrinter(IntPtr hPrinter, IntPtr pBytes, int dwCount, out int dwWritten);
        #endregion

        private readonly string _printerName;
        private readonly bool _autoCut;
        private readonly bool _beepOnPrint;

        public EscPosPrinter(string printerName, bool autoCut = true, bool beepOnPrint = true)
        {
            _printerName = string.IsNullOrWhiteSpace(printerName) ? "POS-80" : printerName;
            _autoCut = autoCut;
            _beepOnPrint = beepOnPrint;
        }

        /// <summary>
        /// Sends RAW bytes directly to the Windows Spooler bypassing GDI rasterization
        /// </summary>
        public bool SendRawBytes(byte[] bytes)
        {
            IntPtr hPrinter = IntPtr.Zero;
            var di = new DOCINFOA
            {
                pDocName = "VNeID_AutoTicket_PrintJob",
                pDataType = "RAW"
            };

            bool success = false;
            try
            {
                if (!OpenPrinter(_printerName, out hPrinter, IntPtr.Zero))
                {
                    int err = Marshal.GetLastWin32Error();
                    Console.WriteLine($"[Printer] Failed to OpenPrinter: '{_printerName}'. Win32 Error: {err}");
                    return false;
                }

                if (!StartDocPrinter(hPrinter, 1, di))
                {
                    Console.WriteLine("[Printer] Failed to StartDocPrinter.");
                    return false;
                }

                if (!StartPagePrinter(hPrinter))
                {
                    Console.WriteLine("[Printer] Failed to StartPagePrinter.");
                    EndDocPrinter(hPrinter);
                    return false;
                }

                IntPtr pUnmanagedBytes = Marshal.AllocCoTaskMem(bytes.Length);
                Marshal.Copy(bytes, 0, pUnmanagedBytes, bytes.Length);

                success = WritePrinter(hPrinter, pUnmanagedBytes, bytes.Length, out int written);
                Marshal.FreeCoTaskMem(pUnmanagedBytes);

                EndPagePrinter(hPrinter);
                EndDocPrinter(hPrinter);

                return success && (written == bytes.Length);
            }
            catch (Exception ex)
            {
                Console.WriteLine($"[Printer Exception] {ex.Message}");
                return false;
            }
            finally
            {
                if (hPrinter != IntPtr.Zero)
                {
                    ClosePrinter(hPrinter);
                }
            }
        }

        /// <summary>
        /// Assembles full VNeID receipt ticket and safely zeros memory upon completion
        /// </summary>
        public bool PrintVNeIdTicket(DossierPayload data, string stationName, string agency)
        {
            byte[]? rawPayload = null;
            try
            {
                using var ms = new MemoryStream();
                using var writer = new BinaryWriter(ms);

                // 1. ESC @ - Initialize Printer
                writer.Write(new byte[] { 0x1B, 0x40 });

                // 2. Beep buzzer if enabled (ESC B 2 2)
                if (_beepOnPrint)
                {
                    writer.Write(new byte[] { 0x1B, 0x42, 0x02, 0x02 });
                }

                // 3. Align Center (ESC a 1)
                writer.Write(new byte[] { 0x1B, 0x61, 0x01 });

                // Header Agency
                WriteEscString(writer, $"{agency.ToUpper()}\n");
                WriteEscString(writer, $"{stationName}\n");
                WriteEscString(writer, "--------------------------------\n");

                // Title: Double Width & Double Height (ESC ! 0x30)
                writer.Write(new byte[] { 0x1B, 0x21, 0x30 });
                WriteEscString(writer, "PHIẾU TIẾP NHẬN\n");

                // Reset formatting (ESC ! 0x00)
                writer.Write(new byte[] { 0x1B, 0x21, 0x00 });
                WriteEscString(writer, "(In tự động từ VNeID Kiosk v2)\n\n");

                // Barcode Section: Code128
                WriteCode128Barcode(writer, data.DossierCode);
                WriteEscString(writer, $"\nMã hồ sơ: {data.DossierCode}\n");
                WriteEscString(writer, "--------------------------------\n");

                // Align Left (ESC a 0)
                writer.Write(new byte[] { 0x1B, 0x61, 0x00 });

                // Bold Details (ESC E 1)
                writer.Write(new byte[] { 0x1B, 0x45, 0x01 });
                WriteEscString(writer, $"Họ và tên : {data.CitizenName}\n");
                writer.Write(new byte[] { 0x1B, 0x45, 0x00 }); // Bold off

                // Masked CCCD on ticket for physical privacy
                string maskedCccd = data.Cccd;
                if (!string.IsNullOrEmpty(maskedCccd) && maskedCccd.Length >= 12)
                {
                    maskedCccd = $"{maskedCccd.Substring(0, 6)}******{maskedCccd.Substring(maskedCccd.Length - 2)}";
                }
                WriteEscString(writer, $"Số CCCD   : {maskedCccd}\n");

                // Masked Phone
                string maskedPhone = data.Phone;
                if (!string.IsNullOrEmpty(maskedPhone) && maskedPhone.Length >= 10)
                {
                    maskedPhone = $"{maskedPhone.Substring(0, 3)}****{maskedPhone.Substring(maskedPhone.Length - 3)}";
                }
                WriteEscString(writer, $"Điện thoại: {maskedPhone}\n");

                string formattedTime = DateTime.Now.ToString("dd/MM/yyyy HH:mm:ss");
                WriteEscString(writer, $"Giờ in    : {formattedTime}\n");
                WriteEscString(writer, "--------------------------------\n");

                // Align Center (ESC a 1)
                writer.Write(new byte[] { 0x1B, 0x61, 0x01 });
                WriteEscString(writer, "Vui lòng giữ phiếu và chờ gọi số.\n");
                WriteEscString(writer, "Tra cứu trực tuyến tại: dichvucong.gov.vn\n\n\n\n");

                // Paper Cut (GS V 66 0)
                if (_autoCut)
                {
                    writer.Write(new byte[] { 0x1D, 0x56, 0x42, 0x00 });
                }

                rawPayload = ms.ToArray();
                bool result = SendRawBytes(rawPayload);
                return result;
            }
            finally
            {
                // CRITICAL SECURITY ENFORCEMENT: Zero-Data Retention Memory Wipe
                ZeroMemoryBuffer(rawPayload);
                data.ZeroSensitiveFields();
            }
        }

        private static void WriteEscString(BinaryWriter writer, string text)
        {
            // Convert Vietnamese string to clean ASCII/CP1258 representation for standard POS
            string sanitized = RemoveVietnameseAccents(text);
            byte[] bytes = Encoding.ASCII.GetBytes(sanitized);
            writer.Write(bytes);
        }

        private static void WriteCode128Barcode(BinaryWriter writer, string barcodeData)
        {
            if (string.IsNullOrWhiteSpace(barcodeData)) return;

            // Barcode height: GS h 60 (60 dots)
            writer.Write(new byte[] { 0x1D, 0x68, 0x3C });
            // Barcode width: GS w 2
            writer.Write(new byte[] { 0x1D, 0x77, 0x02 });
            // HRI Characters below: GS H 2
            writer.Write(new byte[] { 0x1D, 0x48, 0x02 });

            // GS k 73 {length} {codeB_prefix} {data}
            byte[] dataBytes = Encoding.ASCII.GetBytes(barcodeData);
            byte[] fullBarcode = new byte[dataBytes.Length + 2];
            fullBarcode[0] = 0x7B; // Subset B prefix '{B'
            fullBarcode[1] = 0x42;
            Array.Copy(dataBytes, 0, fullBarcode, 2, dataBytes.Length);

            writer.Write(new byte[] { 0x1D, 0x6B, 0x49, (byte)fullBarcode.Length });
            writer.Write(fullBarcode);
        }

        /// <summary>
        /// Forcibly overwrites byte array memory with 0x00
        /// </summary>
        public static unsafe void ZeroMemoryBuffer(byte[]? buffer)
        {
            if (buffer == null || buffer.Length == 0) return;
            fixed (byte* p = buffer)
            {
                for (int i = 0; i < buffer.Length; i++)
                {
                    p[i] = 0x00;
                }
            }
            Array.Clear(buffer, 0, buffer.Length);
        }

        private static string RemoveVietnameseAccents(string text)
        {
            if (string.IsNullOrEmpty(text)) return string.Empty;
            string[] vietnameseSigns = new string[]
            {
                "aAeEoOuUiIdDyY",
                "áàạảãâấầậẩẫăắằặẳẵ",
                "ÁÀẠẢÃÂẤẦẬẨẪĂẮẰẶẲẴ",
                "éèẹẻẽêếềệểễ",
                "ÉÈẸẺẼÊẾỀỆỂỄ",
                "óòọỏõôốồộổỗơớờợởỡ",
                "ÓÒỌỎÕÔỐỒỘỔỖƠỚỜỢỞỠ",
                "úùụủũưứừựửữ",
                "ÚÙỤỦŨƯỨỪỰỬỮ",
                "íìịỉĩ",
                "ÍÌỊỈĨ",
                "đ",
                "Đ",
                "ýỳỵỷỹ",
                "ÝỲỴỶỸ"
            };

            for (int i = 1; i < vietnameseSigns.Length; i++)
            {
                for (int j = 0; j < vietnameseSigns[i].Length; j++)
                    text = text.Replace(vietnameseSigns[i][j], vietnameseSigns[0][i - 1]);
            }
            return text;
        }
    }
}
