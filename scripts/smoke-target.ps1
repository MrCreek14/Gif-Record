param([string]$ReadyFile, [int]$LifetimeSeconds = 20)

Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class SmokeDpi {
    [DllImport("user32.dll")]
    public static extern bool SetProcessDpiAwarenessContext(IntPtr value);
}
'@
[SmokeDpi]::SetProcessDpiAwarenessContext([IntPtr](-4)) | Out-Null
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$form = New-Object System.Windows.Forms.Form
$form.FormBorderStyle = 'None'
$form.StartPosition = 'Manual'
$form.Location = New-Object System.Drawing.Point(100,100)
$form.ClientSize = New-Object System.Drawing.Size(200,150)
$form.TopMost = $true
$form.Text = 'LightGif Smoke Target'
$form.BackColor = [System.Drawing.Color]::White
$band = New-Object System.Windows.Forms.Panel
$band.Dock = 'Top'
$band.Height = 80
$band.BackColor = [System.Drawing.Color]::DarkOrange
$form.Controls.Add($band)
$bar = New-Object System.Windows.Forms.Panel
$bar.Size = New-Object System.Drawing.Size(40,120)
$bar.BackColor = [System.Drawing.Color]::RoyalBlue
$form.Controls.Add($bar)
$bar.BringToFront()
$form.Add_Shown({
    if ($ReadyFile) {
        $origin = $form.PointToScreen([System.Drawing.Point]::Empty)
        $proof = @{ x=$origin.X; y=$origin.Y; width=$form.ClientSize.Width; height=$form.ClientSize.Height; handle=$form.Handle.ToInt64(); processId=$PID; title=$form.Text }
        [System.IO.File]::WriteAllText($ReadyFile, ($proof | ConvertTo-Json -Compress))
    }
})
$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = 80
$script:step = 0
$timer.Add_Tick({
    $script:step++
    $bar.Left = ($script:step * 13) % 160
    $bar.Top = 15
    $bar.BackColor = if ($script:step % 2) { [System.Drawing.Color]::RoyalBlue } else { [System.Drawing.Color]::ForestGreen }
    $form.Refresh()
    if ($script:step * 80 -gt $LifetimeSeconds * 1000) { $form.Close() }
})
$timer.Start()
[System.Windows.Forms.Application]::Run($form)
$timer.Dispose()
$form.Dispose()
