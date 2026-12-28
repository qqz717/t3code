#import <AppKit/AppKit.h>
#import <ApplicationServices/ApplicationServices.h>
#import <dlfcn.h>
#import <objc/runtime.h>

// Read only ordinary desktops. Do not persist ephemeral Space numbers.
static int (*connection)(void);
static CFArrayRef (*displays)(int);
static CFArrayRef (*membership)(int,int,CFArrayRef);
static BOOL performMove;
static Class moveClass;
static SEL moveInit;
static AXError (*windowNumber)(AXUIElementRef,CGWindowID *);
static BOOL testedOS(void) {
    NSOperatingSystemVersion os=NSProcessInfo.processInfo.operatingSystemVersion;
    return os.majorVersion==27 && os.minorVersion==2 && os.patchVersion==1;
}
static void loadAPIs(void) {
    if (!testedOS()) return;
    void *sky=dlopen("/System/Library/PrivateFrameworks/SkyLight.framework/SkyLight",RTLD_LAZY|RTLD_LOCAL);
    if (sky) {
        connection=dlsym(sky,"SLSMainConnectionID");
        displays=dlsym(sky,"SLSCopyManagedDisplaySpaces");
        membership=dlsym(sky,"SLSCopySpacesForWindows");
        moveClass=NSClassFromString(@"SLSBridgedMoveWindowsToManagedSpaceOperation");
        moveInit=NSSelectorFromString(@"initWithWindows:spaceID:");
        SEL action=NSSelectorFromString(@"performWithWMBridgeDelegate");
        Method init=class_getInstanceMethod(moveClass,moveInit);
        Method send=class_getInstanceMethod(moveClass,action);
        performMove=init && send && !strcmp(method_getTypeEncoding(init),"@32@0:8@16Q24") &&
            !strcmp(method_getTypeEncoding(send),"v16@0:8");
    }
    windowNumber=dlsym(RTLD_DEFAULT,"_AXUIElementGetWindow");
}
static NSArray *ordinaryDesktops(NSArray *raw) {
    if (![raw isKindOfClass:NSArray.class]) return @[];
    NSMutableArray *result=[NSMutableArray array];
    for (NSDictionary *d in raw) {
        if (![d isKindOfClass:NSDictionary.class] || ![d[@"Spaces"] isKindOfClass:NSArray.class] ||
            ![d[@"Current Space"] isKindOfClass:NSDictionary.class] ||
            ![d[@"Display Identifier"] isKindOfClass:NSString.class]) continue;
        for (NSDictionary *s in d[@"Spaces"]) {
            if (![s isKindOfClass:NSDictionary.class] || ![s[@"type"] isEqual:@0]) continue;
            NSNumber *n=s[@"id64"] ?: s[@"ManagedSpaceID"];
            NSString *uuid=s[@"uuid"];
            if (![n isKindOfClass:NSNumber.class] || n.longLongValue<=0 ||
                ![uuid isKindOfClass:NSString.class]) continue;
            // The built-in desktop on a shared Main display has an explicit
            // empty UUID. Never generalize this to other unnamed Spaces.
            if ([uuid isEqual:@""] && [n isEqual:@1] && [d[@"Display Identifier"] isEqual:@"Main"])
                uuid=@"default:Main";
            else if (![[NSUUID alloc] initWithUUIDString:uuid]) continue;
            [result addObject:@{@"number":n,@"space":uuid,@"display":d[@"Display Identifier"],
                                @"active":@([n isEqual:d[@"Current Space"][@"id64"]])}];
        }
    }
    return result;
}
static NSArray *desktops(void) {
    if (!connection || !displays || !membership) return @[];
    return ordinaryDesktops(CFBridgingRelease(displays(connection())));
}
static NSDictionary *lookup(NSArray *all,NSString *key,id value) {
    NSDictionary *found=nil;
    for (NSDictionary *d in all) if ([d[key] isEqual:value]) {
        if (found) return nil;
        found=d;
    }
    return found;
}
static NSDictionary *desktop(NSArray *all,NSNumber *wid) {
    if (!wid || !all.count || !membership) return nil;
    NSArray *ids=CFBridgingRelease(membership(connection(),7,(__bridge CFArrayRef)@[wid]));
    return [ids isKindOfClass:NSArray.class] && ids.count==1 ? lookup(all,@"number",ids.firstObject) : nil;
}
static BOOL moveSupported(void) {
    return testedOS() && performMove && connection && displays && membership;
}
@protocol WindowMove
- (void)performWithWMBridgeDelegate;
- (instancetype)initWithWindows:(NSArray *)windows spaceID:(uint64_t)space;
@end
// Submission only. A fresh membership read is required to establish success.
static BOOL submitMove(NSNumber *wid, NSDictionary *target) {
    NSArray *all=desktops();
    NSDictionary *dest=lookup(all,@"space",target[@"space"]);
    NSDictionary *from=desktop(all,wid);
    if (!moveSupported() || !dest || !from || ![dest[@"display"] isEqual:target[@"display"]] ||
        ![from[@"display"] isEqual:dest[@"display"]]) return NO;
    @try {
        id operation=[(id<WindowMove>)[moveClass alloc] initWithWindows:@[wid] spaceID:[dest[@"number"] unsignedLongLongValue]];
        if (!operation) return NO;
        [operation performWithWMBridgeDelegate];
        return YES;
    } @catch (NSException *e) { return NO; }
}
static void doctor(void) {
    printf("AX=%d AXWindowID=%d read=%d bridge=%d supported=%d ordinary=%lu screens=%lu\n",
        AXIsProcessTrusted(),windowNumber!=NULL,connection&&displays&&membership,performMove,moveSupported(),
        (unsigned long)desktops().count,(unsigned long)NSScreen.screens.count);
}
