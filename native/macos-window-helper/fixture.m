#import "WindowCore.h"
#import <unistd.h>
@interface FixtureWindow : NSWindow
@property(nonatomic) BOOL routed;
@end
@implementation FixtureWindow
- (void)sendEvent:(NSEvent *)e {
    if (e.type==NSEventTypeKeyDown && e.keyCode==kVK_ANSI_R) {
        NSUInteger mask=NSEventModifierFlagCommand|NSEventModifierFlagOption|NSEventModifierFlagShift;
        self.routed=(e.modifierFlags & NSEventModifierFlagDeviceIndependentFlagsMask)==mask;
        return;
    }
    [super sendEvent:e];
}
@end
int main(void) {@autoreleasepool{
    [NSApplication sharedApplication]; [NSApp setActivationPolicy:NSApplicationActivationPolicyProhibited];
    FixtureWindow *w=[[FixtureWindow alloc] initWithContentRect:NSMakeRect(75,145,450,300)
       styleMask:NSWindowStyleMaskTitled|NSWindowStyleMaskResizable backing:NSBackingStoreBuffered defer:NO];
    w.animationBehavior=NSWindowAnimationBehaviorNone;
    w.alphaValue=0; w.ignoresMouseEvents=YES; w.hasShadow=NO; w.excludedFromWindowsMenu=YES; w.releasedWhenClosed=NO;
    [w orderBack:nil];
    w.title=@"private title [T3W:main]";
    BOOL held=NO;
    CGEventRef event=CGEventCreateKeyboardEvent(NULL,kVK_ANSI_R,true);
    if(!event)return 10;
    CGEventSetFlags(event,kCGEventFlagMaskCommand);
    [w sendEvent:[NSEvent eventWithCGEvent:event]];
    if(w.routed){ CFRelease(event); return 11; }
    route(kCGEventKeyDown,event,YES,marker(w.title),&held);
    [w sendEvent:[NSEvent eventWithCGEvent:event]];
    CFRelease(event);
    if(!w.routed)return 12;
    printf("%ld\n",(long)w.windowNumber); fflush(stdout);
    dispatch_source_t input=dispatch_source_create(DISPATCH_SOURCE_TYPE_READ,0,0,dispatch_get_main_queue());
    dispatch_source_set_event_handler(input,^{
        char buf[128]={0};
        if(read(0,buf,sizeof(buf)-1)<=0) exit(0);
        double x,y,width,height;
        CGFloat top=NSMaxY(NSScreen.screens.firstObject.frame);
        if(sscanf(buf,"%lf %lf %lf %lf",&x,&y,&width,&height)==4) {
            [w setFrame:NSMakeRect(x,top-y-height,width,height) display:NO];
        }
        NSRect r=w.frame;
        printf("%.1f %.1f %.1f %.1f\n",r.origin.x,top-NSMaxY(r),r.size.width,r.size.height); fflush(stdout);
    });
    dispatch_resume(input);
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW,20*NSEC_PER_SEC),dispatch_get_main_queue(),^{exit(2);});
    [NSApp run];
}}
