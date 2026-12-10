#Requires -RunAsAdministrator

[CmdletBinding()]
param(
    [string] $Path = 'D:\CRM',
    [ValidatePattern('^[a-zA-Z0-9_-]+$')]
    [string] $ShareName = 'CRM',
    [Parameter(Mandatory)]
    [string[]] $Account
)

$ErrorActionPreference = 'Stop'
$directory = [System.IO.Path]::GetFullPath($Path)
if ($directory -eq [System.IO.Path]::GetPathRoot($directory) -or $directory.StartsWith('\\')) {
    throw 'Specify a dedicated local directory.'
}
$accountSids = @($Account | ForEach-Object {
    $principal = [System.Security.Principal.NTAccount]::new($_)
    $principal.Translate([System.Security.Principal.SecurityIdentifier])
})
$share = Get-SmbShare -Name $ShareName -ErrorAction SilentlyContinue
if ($share) {
    if ($share.Path.TrimEnd('\') -ne $directory.TrimEnd('\')) {
        throw "Share $ShareName already points to a different directory."
    }
    Get-SmbShareAccess -Name $ShareName
    return
}

if (Test-Path -LiteralPath $directory) {
    $item = Get-Item -LiteralPath $directory -Force
    if (!$item.PSIsContainer -or ($item.Attributes -band [System.IO.FileAttributes]::ReparsePoint)) {
        throw 'Specify a regular directory.'
    }
} else {
    $acl = [System.Security.AccessControl.DirectorySecurity]::new()
    $acl.SetAccessRuleProtection($true, $false)
    $system = [System.Security.Principal.SecurityIdentifier]::new('S-1-5-18')
    $admins = [System.Security.Principal.SecurityIdentifier]::new('S-1-5-32-544')
    foreach ($sid in @($system, $admins) + $accountSids) {
        $rule = [System.Security.AccessControl.FileSystemAccessRule]::new(
            $sid, 'FullControl', 'ContainerInherit, ObjectInherit', 'None', 'Allow'
        )
        $acl.AddAccessRule($rule)
    }
    $null = [System.IO.Directory]::CreateDirectory($directory, $acl)
}
New-SmbShare -Name $ShareName -Path $directory -FullAccess $Account
