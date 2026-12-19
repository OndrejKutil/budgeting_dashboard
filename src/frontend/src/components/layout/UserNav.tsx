import { useAuth } from '@/contexts/auth-context';
import { useUser } from '@/contexts/user-context';
import { Button } from '@/components/ui/button';
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuLabel,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { LogOut, User, LayoutDashboard, Sparkles } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { getProfileAvatarUrl } from '@/lib/user-avatar';
import { useHasUnseenChangelog } from '@/lib/changelog-seen';

export function UserNav() {
    const { logout, userId } = useAuth();
    const { profile, t } = useUser();
    const navigate = useNavigate();
    const hasUnseen = useHasUnseenChangelog();

    const handleLogout = async () => {
        await logout();
        navigate('/');
    };

    const displayName = profile?.user_metadata?.full_name || (userId ? `ID: ${userId.slice(0, 8)}...` : t('common.user'));
    const email = profile?.email;
    const avatarUrl = getProfileAvatarUrl(profile);

    const getInitials = () => {
        if (!profile) return 'U';

        // Try to get initials from full name
        const fullName = profile.user_metadata?.full_name;
        if (fullName) {
            return fullName
                .split(' ')
                .map((n: string) => n[0])
                .join('')
                .toUpperCase()
                .slice(0, 2);
        }

        // Fallback to email
        if (profile.email) {
            return profile.email[0].toUpperCase();
        }

        return 'U';
    };

    return (
        <DropdownMenu>
            <DropdownMenuTrigger asChild>
                <Button variant="ghost" className="relative h-8 w-8 rounded-full">
                    <Avatar className="h-8 w-8">
                        <AvatarImage src={avatarUrl} alt={displayName} referrerPolicy="no-referrer" />
                        <AvatarFallback className="bg-primary text-xs font-bold text-primary-foreground">
                            {getInitials()}
                        </AvatarFallback>
                    </Avatar>
                    {hasUnseen && (
                        <span
                            className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full border-2 border-background bg-primary"
                            aria-label={t('userMenu.whatsNew')}
                        />
                    )}
                </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" sideOffset={10} className="w-56">
                <DropdownMenuLabel className="font-normal">
                    <div className="flex flex-col space-y-1">
                        <p className="text-sm font-medium leading-none">{displayName}</p>
                        {email && (
                            <p className="text-xs leading-none text-muted-foreground">
                                {email}
                            </p>
                        )}
                    </div>
                </DropdownMenuLabel>
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={() => navigate('/dashboard')}>
                    <LayoutDashboard className="mr-2 h-4 w-4" />
                    {t('nav.dashboard')}
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => navigate('/dashboard/profile')}>
                    <User className="mr-2 h-4 w-4" />
                    {t('nav.profile')}
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => navigate('/changelog')}>
                    <Sparkles className="mr-2 h-4 w-4" />
                    {t('userMenu.whatsNew')}
                    {hasUnseen && <span className="ml-auto h-2 w-2 rounded-full bg-primary" aria-hidden />}
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={handleLogout} className="text-destructive focus:text-destructive">
                    <LogOut className="mr-2 h-4 w-4" />
                    {t('userMenu.logOut')}
                </DropdownMenuItem>
            </DropdownMenuContent>
        </DropdownMenu>
    );
}
